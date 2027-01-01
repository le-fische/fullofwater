import { aiRoadMargin, isNurburgringCircuit, isSpaSpecCircuit } from './nurburgring-ai';
import { SPA_QUALIFYING_SECONDS, qualifyingSeconds } from './qualifying-clock';
import { decodeQualiPhase, validFrame, type FieldFrame } from './shared-field';
import { PitRoute, strategy, type Visit } from './ai-pit';
import { pitSeries } from './pit-manager';
import type { CircuitPitLaneConfig } from '../../common/circuit-features';
import * as THREE from 'three';
import { RaceCarState } from './race-control';
import { getSectorIndexAtDistance, getTrackSectorDefinitions, type TrackSectorDefinition } from '../../common/track-sectors';
import { resolvePeerVehicleContacts, type PeerPhysicsSnapshot } from '../physics/multiplayer-physics';
import { blueReason } from './race-display';
import type { RaceTimingSnapshot } from '../../common/protocol';
import { classifiedTime, createDriverRaceTiming, buildRaceTimingSnapshot } from './race-timing';
import { applyQualifyingOrder, driverIndex, noise, type Grid, type Entry } from './ai-grid';
import { createDriverStyle, racecraft, type DriverStyle, type Move, type Traffic } from './ai-racecraft';
import { VehicleRegistry } from '../../common/vehicle-registry';
import { AiStint } from './ai-stint';
import { AiTrack } from './ai-track';
import {
  computeRollingGridSpawn,
  computeStaggeredGridSpawn,
  getRollingStartProfile,
  type RollingStartTrackProfile,
  type StartFormat,
} from './race-start';
import type { TrackMode } from '../../common/types';
import { NearbyCar } from '../render/cockpit/micro-radar-display';

export enum RaceFlagStatus {
  GREEN = 'GREEN',
  SECTOR_1_YELLOW = 'SECTOR_1_YELLOW',
  SECTOR_2_YELLOW = 'SECTOR_2_YELLOW',
  SECTOR_3_YELLOW = 'SECTOR_3_YELLOW',
  SECTOR_4_YELLOW = 'SECTOR_4_YELLOW',
  SECTOR_5_YELLOW = 'SECTOR_5_YELLOW',
  SECTOR_6_YELLOW = 'SECTOR_6_YELLOW',
  SECTOR_7_YELLOW = 'SECTOR_7_YELLOW',
  SECTOR_8_YELLOW = 'SECTOR_8_YELLOW',
  SECTOR_9_YELLOW = 'SECTOR_9_YELLOW',
  SECTOR_10_YELLOW = 'SECTOR_10_YELLOW',
  FULL_YELLOW = 'FULL_YELLOW',
  RED = 'RED',
}

export type QualiPhase = 'garage' | 'release' | 'outlap' | 'push' | 'inlap' | 'parked';

export interface GridCar {
  condition: RaceCarState;
  id: string;
  entryIndex?: number;
  number: string;
  name: string;
  color: string;
  distanceM: number;
  speedKmh: number;
  worldPos: THREE.Vector3;
  headingRad: number;
  up: THREE.Vector3;
  forward: THREE.Vector3;
  gridOffset: number;
  offset: number;
  travel: number;
  braking: boolean;
  flashUntil?: number;
  nextFlashAt?: number;
  pursuitSec?: number;
  courtesyUntil?: number;
  curvature: number;
  stint: AiStint;
  spin: number;
  entry?: Entry;
  driver: number;
  completed: number;
  startGap: number;
  lapLoss: number;
  move: Move;
  style?: DriverStyle;
  hold: number;
  lane: number;
  shift: number;
  latVel: number;
  lapStart: number;
  lastLap: number | null;
  bestLap: number | null;
  finish: number | null;
  pit?: Visit;
  remotePit?: boolean;
  pitLap: number;
  stops: number;
  box: number;
  stallIndex?: number;
  stallWave?: number;
  lastStop: number;
  lateralKick:number;
  yawKick:number;
  lastImpactAt?: number;
  mistakeAt?: number;
  recoveryUntil?: number;
  qualiPhase?: QualiPhase;
  invalidLap?: boolean;
  inGarage?: boolean;
  releaseAtSec?: number;
  qualiPushTarget?: number;
  pushLapsDone?: number;
  parkedAtSec?: number;
  formationLaneOffsetM?: number;
  greenTravel?: number;
  classReleaseDelaySec?: number;
  formationColumn?: 'left' | 'right';
}

/** Solo pace drivers and surveyed pit-lane traffic. */
export class CompetitionField {
  public cars: GridCar[] = [];
  public flagStatus = RaceFlagStatus.GREEN;
  public sessionMode: 'race' | 'qualifying' = 'race';
  public startFormat: StartFormat = 'standing_f1_5lights';
  public rollingFormationActive = false;
  public rollingProfile?: RollingStartTrackProfile;
  private externalRollingControl = false;
  public qualiDurationSec = SPA_QUALIFYING_SECONDS;
  public qualiChequered = false;
  private line?: AiTrack;
  private readonly nearbyRivals: GridCar[] = [];
  private route?: PitRoute;
  private sectors: TrackSectorDefinition[]=[];
  private humanWarnings=0;
  private automaticFlag=RaceFlagStatus.GREEN;

  setHumanWarnings(mask:number) {
    this.humanWarnings=mask;
    if (!this.cars.length) this.applyWarnings(mask);
  }

  private applyWarnings(mask:number) {
    const next=mask===0 ? RaceFlagStatus.GREEN : (mask & (mask-1))!==0 ? RaceFlagStatus.FULL_YELLOW :
      'SECTOR_'+(32-Math.clz32(mask))+'_YELLOW' as RaceFlagStatus;
    // Preserve manual race director overrides, including red flag.
    if (this.flagStatus===this.automaticFlag) this.flagStatus=next;
    this.automaticFlag=next;
  }

  private sectorAt(d:number) {
    return 1+getSectorIndexAtDistance(this.sectors,d);
  }


  roadAt(distance: number) {
    const line = this.line;
    return line?.nodes[Math.floor(distance/line.step)%line.nodes.length];
  }

  lastIncident?: {at:number;car:string;fault:string;peerId?:string};
  // The guest solves its own chassis. Only the host commits the AI half
  // of this contact, using the received pose without moving the peer twice.
  resolveGuestContact(peer: PeerPhysicsSnapshot, dt: number) {
    const [x,y,z] = peer.pos, [qx,qy,qz,w] = peer.quat;
    const nearby = this.nearbyPhysics({x,y,z},peer.peerId);
    if (!nearby.length) return;
    resolvePeerVehicleContacts({
      translation:()=>({x,y,z}), rotation:()=>({x:qx,y:qy,z:qz,w}),
      linvel:()=>({x:peer.vel[0],y:peer.vel[1],z:peer.vel[2]}),
      angvel:()=>({x:0,y:0,z:0}),
      setTranslation(){}, setLinvel(){}, setAngvel(){},
    },nearby,dt,peer);
  }

  nearbyPhysics(pos: {x:number; y:number; z:number}, peerId=this.grid?.entries[this.grid.playerSlot].peerId): PeerPhysicsSnapshot[] {
    const cars: PeerPhysicsSnapshot[] = [];
    for (const car of this.cars) {
      const p = car.worldPos;
      if (car.inGarage || car.finish!==null || (p.x-pos.x)**2+(p.z-pos.z)**2>60**2 || Math.abs(p.y-pos.y)>3) continue;
      const speed = car.speedKmh/3.6;
      const entryModel = car.entry?.model;
      const spec = entryModel ? VehicleRegistry.getVehicle(entryModel) : undefined;
      const massKg = spec?.chassis.massKg ?? 1200;
      const halfWidthM = spec ? Math.max(0.84, Math.min(1.06, Math.max(spec.chassis.trackFrontM, spec.chassis.trackRearM) * 0.56)) : 0.94;
      const halfLengthM = spec ? Math.max(1.95, Math.min(2.65, spec.chassis.wheelbaseM * 0.82)) : 2.22;
      cars.push({
        peerId:car.id,
        pos:[p.x,p.y+.4,p.z],
        quat:[0,Math.sin(car.headingRad/2),0,Math.cos(car.headingRad/2)],
        vel:[car.forward.x*speed+car.forward.z*car.lateralKick,car.forward.y*speed,
          car.forward.z*speed-car.forward.x*car.lateralKick],
        speedKmh:car.speedKmh,
        massKg,
        halfWidthM,
        halfLengthM,
        onImpact:({x,z,yaw,fault})=>{
          // Per-car impulse budget prevents 16x 240Hz substep stacking into wall-slams
          if (car.lastImpactAt !== undefined && this.elapsed - car.lastImpactAt < 0.04) return;
          car.lastImpactAt = this.elapsed;
          const f=car.forward, scale=Math.max(.001,f.x*f.x+f.z*f.z);
          const inPit = Boolean(car.pit || car.remotePit);
          if (!this.remoteFrame && !this.rollingFormationActive) {
            car.condition.impact((x*f.x+z*f.z)/scale,(x*f.z-z*f.x)/scale,inPit ? 0 : this.sectorAt(car.distanceM),
              this.sessionMode==='race' && fault==='peer');
          }
          const dFwd = THREE.MathUtils.clamp((x*f.x+z*f.z)/scale, -5.5, 5.5);
          const latLimit = inPit ? 0.9 : 2.6;
          const dLat = THREE.MathUtils.clamp((x*f.z-z*f.x)/scale, -latLimit, latLimit);
          const maxLatKick = inPit ? 1.2 : 3.5;
          car.speedKmh=Math.max(Math.max(0, car.speedKmh * 0.45), car.speedKmh+3.6*dFwd);
          car.lateralKick=THREE.MathUtils.clamp(car.lateralKick+dLat,-maxLatKick,maxLatKick);
          car.yawKick=THREE.MathUtils.clamp(car.yawKick+THREE.MathUtils.clamp(yaw,-0.16,0.16),-.22,.22);
          car.hold=Math.max(car.hold,0.45);
          if (Math.hypot(x,z)>1.5) this.lastIncident={at:this.elapsed,car:car.number,fault,peerId};
        }});
    }
    return cars;
  }
  private readonly splits = new Map<string, Map<number, number>>();
  private timingSource?: RaceTimingSnapshot;
  private timingCache?: RaceTimingSnapshot;

  private remoteFrame?: FieldFrame;
  private frameAge=0;

  receiveField(frame:FieldFrame, final=false) {
    if (!this.line || !validFrame(frame,this) || (this.remoteFrame && frame.ms<this.remoteFrame.ms)) return;
    const first = !this.remoteFrame;
    this.remoteFrame=frame;
    this.lastIncident=frame.incident;
    if (frame.flag) this.flagStatus=frame.flag;
    for (const car of this.cars) {
      car.condition.unpack(0);
      car.condition.penalty=0;
    }
    for (const [i,code,seconds] of frame.control ?? []) {
      this.cars[i].condition.unpack(code);
      if (this.cars[i].condition.penaltiesEnabled) this.cars[i].condition.penalty=seconds;
    }
    if (frame.formation!==undefined) this.rollingFormationActive=frame.formation;
    this.frameAge=0;
    this.elapsed=frame.ms/1000;
    this.timingSource=undefined;
    this.cars.forEach((c,i)=>{
      const row=frame.rows[i];
      if (frame.greenCm) c.greenTravel=frame.greenCm[i]/100;
      c.completed=row[3];
      c.finish=row[4]<0 ? null : row[4]/1000;
      c.lastLap=row[5]<0 ? null : row[5]/1000;
      c.bestLap=row[6]<0 ? null : row[6]/1000;
      c.lapStart=row[7]/1000;
      c.driver=row[8];
      c.name=c.entry!.crew[c.driver].tag;
      c.braking=!!row[9];
      c.flashUntil=undefined;
      // Discard the guest's initial parked visit once the host owns the pose.
      c.pit=undefined;
      c.remotePit=row[10]>=0;
      c.speedKmh=row[2]/10;
      c.box=row[11]/100;
      const decoded = decodeQualiPhase(row[12] ?? 0);
      c.inGarage = decoded.inGarage;
      c.qualiPhase = decoded.qualiPhase;
    });
    for (const [slot,endMs] of frame.flashes ?? []) this.cars[slot].flashUntil=endMs/1000;
    this.followHost(0,first || final);
  }

  // Dead-reckon only between host updates. Never run a second strategy,
  // collision or lap counter on the guest.
  followHost(dt:number,snap=false) {
    if (!this.remoteFrame || !this.line) return;
    dt=Math.min(dt,.35-this.frameAge);
    this.frameAge+=dt;
    this.elapsed=this.remoteFrame.ms/1000+this.frameAge;
    const length=this.line.circuit.totalLengthM;
    const alpha=1-Math.exp(-dt*14);
    for (let i=0;i<this.cars.length;i++) {
      const c=this.cars[i], r=this.remoteFrame.rows[i];
      if (c.inGarage) continue;
      const speed=c.speedKmh/3.6;
      const target=r[0]/100+speed*this.frameAge;
      const jump=snap || Math.abs(target-c.travel)>15;
      const prev=c.travel;
      c.travel=jump ? target : THREE.MathUtils.lerp(c.travel+speed*dt,target,alpha);
      c.shift=THREE.MathUtils.lerp(c.shift,r[1]/100,jump?1:alpha);
      c.distanceM=(c.travel-c.startGap+length)%length;
      c.spin=(c.spin+Math.max(0,c.travel-prev)/.34)%(2*Math.PI);
      if (c.remotePit && this.route) {
        this.route.place(c,{s:Math.min(this.route.end,r[10]/100+speed*this.frameAge),box:c.box});
      } else this.pose(c,c.stint.track,!jump);
    }
  }

  // Only human timing entries enter the lobby. Each client adds the same host field.
  timing(snapshot: RaceTimingSnapshot | null, playerStarted: boolean, playerDistM?: number): RaceTimingSnapshot | null {
    if (!snapshot || !this.grid || !this.line) return snapshot;
    const isRollingPreLine = !playerStarted && this.startFormat === 'rolling_3lights' && playerDistM !== undefined;
    if (!isRollingPreLine && snapshot === this.timingSource && this.timingCache) return this.timingCache;
    const length = this.line.circuit.totalLengthM;
    const grid=this.grid;
    const entries: RaceTimingSnapshot["standings"] = snapshot.standings.map(e=>{
      const seat=grid.entries.findIndex(row=>row.peerId===e.peerId);
      const slot=seat<0 ? grid.playerSlot : seat;
      const isStarted = seat < 0 ? playerStarted : e.completedLaps > 0 || e.lapProgressRatio > 0;
      let preLineRatio = -(slot + 1) * 8 / length;
      if (!isStarted && this.startFormat === 'rolling_3lights') {
        if (seat < 0 && playerDistM !== undefined && playerDistM > length * 0.5) {
          preLineRatio = (playerDistM - length) / length;
        } else if (this.rollingProfile) {
          const baseBack = this.rollingProfile.leaderSpawnBackM + slot * 9.0;
          preLineRatio = -baseBack / length;
        }
      }
      return {...e, division:grid.entries[slot].division,
      lapProgressRatio: isStarted ? e.lapProgressRatio : preLineRatio,
      totalRaceTimeMs: e.status==='finished' ? e.totalRaceTimeMs : null,
    };});
    const isQuali = snapshot.mode === 'qualifying' || this.sessionMode === 'qualifying';
    for (const c of this.cars) {
      const e = createDriverRaceTiming({peerId:c.id,driverTag:c.name,
        carNumber:c.number,liveryIndex:0});
      e.division=c.entry?.division;
      e.damageCode=c.condition.pack();
      e.isLapValid = !isQuali || !c.invalidLap;
      e.penaltySeconds=isQuali ? 0 : c.condition.seconds;
      const inPitNow = !!(c.pit || c.remotePit || c.inGarage || c.qualiPhase === 'parked' || c.qualiPhase === 'garage');
      e.inPits = inPitNow;
      if (isQuali) {
        e.runPhase = inPitNow
          ? 'PIT'
          : c.qualiPhase === 'outlap'
            ? 'OUT'
            : c.qualiPhase === 'inlap'
              ? 'IN'
              : c.qualiPhase === 'push'
                ? 'PUSH'
                : undefined;
      }
      e.completedLaps = c.completed;
      e.lapProgressRatio = c.finish===null && !c.inGarage
        ? Math.max(0, Math.min(1, (c.travel-c.startGap)/length-c.completed))
        : 0;
      e.currentLapTimeMs = Math.max(0, (this.elapsed-c.lapStart)*1000);
      e.lastLapTimeMs = c.lastLap===null ? null : c.lastLap*1000;
      e.bestLapTimeMs = c.bestLap===null ? null : c.bestLap*1000;
      if (isQuali) {
        e.status = this.qualiChequered && (c.qualiPhase === 'parked' || c.inGarage) ? 'finished' : 'racing';
      } else if (c.finish!==null) {
        e.status='finished';
        e.totalRaceTimeMs=Math.round(c.finish*1000);
      }
      // Use the same centimetre precision on both ends when a final
      // snapshot freezes lapped cars still on their way to the line.
      if (snapshot.isFinal && !isQuali && c.finish===null)
        e.lapProgressRatio=(Math.round(c.travel*100)/100-c.startGap)/length-c.completed;
      if (this.remoteFrame && !isQuali) {
        const idx=entries.length-snapshot.standings.length;
        e.lapProgressRatio=c.finish===null ? (this.remoteFrame.rows[idx][0]/100-c.startGap)/length-c.completed : 0;
      }
      entries.push(e);
    }
    const multiClass = grid.mode==='wec' || grid.mode==='imsa' || grid.mode==='n24' || grid.mode==='nls';
    if (!multiClass) for (const e of entries) e.division=undefined;
    const result = buildRaceTimingSnapshot(entries,snapshot.sessionId,isQuali ? 'qualifying' : 'race',this.laps,false,
      snapshot.updatedAtMs,snapshot.sessionElapsedMs);
    // Measure intervals at the same track position in races, or by best lap in qualifying.
    const classes = new Map<string,number>();
    const classLeaders = new Map<string,Map<number,number>>();
    const classFinish = new Map<string,number>();
    const classPoleMs = new Map<string,number>();
    let previous: Map<number,number> | undefined;
    for (const row of result.standings) {
      const progress = row.completedLaps+row.lapProgressRatio;
      const split = Math.floor(progress*100);
      const times = this.splits.get(row.peerId) ?? new Map<number,number>();
      if (!isQuali) {
        if (!times.has(split)) times.set(split,this.elapsed);
        if (times.size>120) times.delete(times.keys().next().value!);
        this.splits.set(row.peerId,times);
        const prior = previous?.get(split);
        if (row.status==='racing' && prior!==undefined && split>0)
          row.intervalMs = Math.max(0,(times.get(split)!-prior)*1000);
        previous = times;
      }
      if (multiClass) {
        const division = row.division!;
        const place = (classes.get(division) ?? 0)+1;
        classes.set(division,place);
        row.division = division;
        row.classPosition = place;
        if (isQuali) {
          if (place===1 && row.bestLapTimeMs!==null) classPoleMs.set(division, row.bestLapTimeMs);
          const pole = classPoleMs.get(division);
          if (pole!==undefined && row.bestLapTimeMs!==null) {
            row.classGapMs = Math.max(0, row.bestLapTimeMs - pole);
          }
        } else {
          const finish=classifiedTime(row);
          if (finish!==null && row.status==='finished') {
            const key=division+'/'+row.completedLaps;
            if (place===1) classFinish.set(key,finish);
            const first=classFinish.get(key);
            if (first!==undefined) row.classGapMs=finish-first;
            continue;
          }
          if (place===1) classLeaders.set(division,times);
          const reference = classLeaders.get(division)?.get(split);
          if (reference!==undefined && split>0) row.classGapMs = Math.max(0,(times.get(split)!-reference)*1000);
        }
      }
    }
    result.qualifyingDurationMs = snapshot.qualifyingDurationMs;
    result.isFinal = snapshot.isFinal;
    this.timingSource = snapshot;
    this.timingCache = result;
    return result;
  }
  grid?: Grid;
  elapsed = 0;
  laps = 5;
  private previousPosition = new THREE.Vector3();
  private ahead = new THREE.Vector3();
  private normal = new THREE.Vector3();
  private trackFwdScratch = new THREE.Vector3();
  private trackSideScratch = new THREE.Vector3();
  private dispScratch = new THREE.Vector3();

  blueFlag(distance: number, lap: number, playerKmh: number) {
    if (!this.grid || !this.line || this.flagStatus!==RaceFlagStatus.GREEN || this.elapsed<6) return '';
    const division = this.grid.entries[this.grid.playerSlot].division;
    const length = this.line.circuit.totalLengthM;
    let nearest = Infinity, warning = '';
    for (const c of this.cars) {
      if (c.inGarage || c.pit || c.remotePit || c.finish!==null || !c.entry) continue;
      const gap = (distance-c.distanceM+length)%length;
      const reason = blueReason(division,c.entry.division,gap,
        (c.travel-c.startGap-distance)/length-lap,c.speedKmh,playerKmh);
      if (reason && gap<nearest) {
        nearest = gap;
        warning = reason+' · #'+c.number+' '+c.entry.division;
      }
    }
    return warning;
  }

  public clear(): void {
    this.line = undefined;
    this.route = undefined;
    this.remoteFrame=undefined;
    this.frameAge=0;
    this.lastIncident=undefined;
    this.timingSource = this.timingCache = undefined;
    this.splits.clear();
    this.humanWarnings=0;
    this.automaticFlag=RaceFlagStatus.GREEN;
    this.grid = undefined;
    this.sessionMode = 'race';
    this.startFormat = 'standing_f1_5lights';
    this.rollingFormationActive = false;
    this.rollingProfile = undefined;
    this.externalRollingControl = false;
    this.qualiDurationSec = SPA_QUALIFYING_SECONDS;
    this.qualiChequered = false;
    this.elapsed = 0;
    this.cars = [];
    this.flagStatus = RaceFlagStatus.GREEN;
  }

  public setExternalRollingControl(enabled: boolean): void {
    this.externalRollingControl = enabled;
  }

  public releaseRollingGreen(): void {
    if (!this.rollingFormationActive) return;
    this.rollingFormationActive = false;
    for (const car of this.cars) {
      car.greenTravel = car.travel;
    }
  }

  public getOverallLeaderDistToLineM(playerDistM: number): number {
    if (!this.line) return 0;
    const total = this.line.circuit.totalLengthM;
    const raw =
      this.grid && this.grid.playerSlot === 0
        ? playerDistM
        : (this.cars[0]?.distanceM ?? playerDistM);
    return raw > total * 0.5 ? raw - total : raw;
  }

  private buildAvailableStalls(pit: CircuitPitLaneConfig, playerBoxes: number | number[]): number[] {
    const reserved = new Set(Array.isArray(playerBoxes) ? playerBoxes : [playerBoxes]);
    const total = Math.max(1, pit.stallCount);
    const available: number[] = [];
    for (let s = 0; s < total; s++) {
      if (!reserved.has(s)) available.push(s);
    }
    if (available.length > 0) return available;
    return Array.from({ length: total }, (_, s) => s);
  }

  public start(
    line: AiTrack,
    laps = 5,
    grid?: Grid,
    pit?: CircuitPitLaneConfig,
    playerBoxes: number | number[] = 0,
    startFormat: StartFormat = 'standing_f1_5lights',
    rollingProfile?: RollingStartTrackProfile
  ): void {
    this.clear();
    this.line = line;
    this.sessionMode = 'race';
    this.startFormat = startFormat;
    const isRolling = startFormat === 'rolling_3lights';
    this.rollingFormationActive = isRolling;
    this.rollingProfile = isRolling
      ? (rollingProfile ?? getRollingStartProfile(line.circuit.circuitId as TrackMode))
      : undefined;
    const minStalls = isNurburgringCircuit(line.circuit.circuitId) && line.circuit.circuitId === 'nordschleife' ? 12 : 20;
    if(isSpaSpecCircuit(line.circuit.circuitId) && pit?.roadwayPoints?.length && pit.stallCount>=minStalls)
      this.route=new PitRoute(pit,line);
    const { samples, totalLengthM } = line.circuit;
    this.sectors=getTrackSectorDefinitions(line.circuit.circuitId,totalLengthM);
    this.grid = grid;
    this.laps = laps;
    const profiles = new Map<string,AiTrack>();
    const slots = grid ? grid.entries.map((_,i)=>i).filter(i=>!grid.entries[i].player) : [0,2];
    const divisions = grid?.entries.map((e) => e.division);
    const availableStalls = this.route ? this.buildAvailableStalls(this.route.pit, playerBoxes) : [0];
    this.cars = slots.map((slot, i) => {
      const entry = grid?.entries[slot];
      const model = entry?.model;
      if (model && !profiles.has(model)) profiles.set(model, new AiTrack(line.circuit,VehicleRegistry.getVehicle(model)));
      const profile = model ? profiles.get(model)! : line;
      const rollingSpawn = isRolling && this.rollingProfile
        ? computeRollingGridSpawn(samples, totalLengthM, slot, this.rollingProfile, divisions)
        : null;
      const spawn = rollingSpawn ?? computeStaggeredGridSpawn(samples, totalLengthM, slot);
      let handoverLap=laps;
      if(grid?.rotate && entry && entry.crew.length>1) {
        for(let lap=1;lap<laps;lap++) {
          if(driverIndex(entry.minutes,laps,lap)>0) { handoverLap=lap; break; }
        }
      }
      // Reuse physical stalls on large grids. Queue teammates in the fast
      // lane instead of assigning boxes beyond the end of the garages.
      const stallWave = this.route ? Math.floor(i / availableStalls.length) : 0;
      const stall = this.route ? availableStalls[i % availableStalls.length] : 0;
      // Nordschleife garages lie after S/F. PitRoute distances are continuous
      // from entry across the lap seam, including boxes on the next lap.
      const stallM = this.route ? this.route.pit.firstStallM + stall*this.route.pit.stallSpacingM : 0;
      const car: GridCar = {
        condition:new RaceCarState(),
        entryIndex: slot,
        stallIndex: stall,
        stallWave,
        box:this.route ? this.route.arc(stallM < this.route.entry ? stallM + totalLengthM : stallM) : 0,
        lateralKick:0, yawKick:0, pitLap:-1, stops:0, lastStop:0,
        entry, driver:0, completed:0,
        startGap: rollingSpawn ? rollingSpawn.distanceBehindLineM : totalLengthM - spawn.slotDistanceM,
        lapLoss:0, move:'line', hold:0, lane:0, shift:0, latVel:0,
        lapStart:0, lastLap:null, bestLap:null, finish:null,
        id: 'ai_' + i, number: entry?.number ?? (i ? '74' : '31'), name: entry?.crew[0].tag ?? (i ? 'AI 74' : 'AI 31'),
        color: entry?.division==='Hypercar'||entry?.division==='GTP' ? '#ef4444' :
          entry?.division==='LMP2' ? '#38bdf8' : entry?.division==='GTD PRO' ? '#34d399' : '#eab308',
        distanceM: spawn.slotDistanceM,
        speedKmh: rollingSpawn ? this.rollingProfile!.paceSpeedKmh : 0,
        worldPos: new THREE.Vector3(), up: new THREE.Vector3(), forward: new THREE.Vector3(),
        headingRad: 0, gridOffset: spawn.lateralOffsetM, offset: spawn.lateralOffsetM,
        travel: 0, braking: false, curvature: 0, stint: new AiStint(profile,laps,i%2 ? 'late' : 'early',!!this.route,handoverLap), spin: 0,
        formationLaneOffsetM: rollingSpawn?.lateralOffsetM,
        formationColumn: rollingSpawn?.column,
        classReleaseDelaySec: rollingSpawn ? rollingSpawn.divisionIndex * 0.45 : 0,
      };
      this.setDriver(car);
      if (!car.style) car.style = createDriverStyle((this.grid?.seed ?? 17) + i * 73 + slot * 19, 'G');
      this.pose(car, profile);
      return car;
    });
  }

  /**
   * Starts a live pit-lane qualifying session on Spa-Francorchamps.
   * Large grids (36 WEC / 61 IMSA) share physical stalls in staggered waves:
   * Wave 0 exits front-to-back from their open boxes; later waves remain hidden
   * in the garage until their stall is clear and their release window opens.
   */
  public startQualifying(
    line: AiTrack,
    grid: Grid,
    pit: CircuitPitLaneConfig,
    playerBoxes: number | number[] = 0,
    durationSec = qualifyingSeconds(line.circuit.circuitId),
    wetness = 0
  ): void {
    this.start(line, 4, grid, pit, playerBoxes);
    this.sessionMode = 'qualifying';
    this.qualiDurationSec = Math.max(60, durationSec);
    this.qualiChequered = false;
    if (!this.route) return;
    const length = line.circuit.totalLengthM;
    const series = pitSeries(grid.mode, line.category === 'f1');

    // Group AI cars by stallWave and order each wave front-to-back (highest box arc first)
    const waves = new Map<number, GridCar[]>();
    for (const car of this.cars) {
      const wave = car.stallWave ?? 0;
      const group = waves.get(wave) ?? [];
      group.push(car);
      waves.set(wave, group);
      this.setQualifyingDriver(car);
      const qualiFuelL = Math.min(110, Math.max(10, 3.0 * car.stint.track.fuelPerKm * (length / 1000)));
      car.stint.fuelL = qualiFuelL;
      car.stint.tyreHealth = 1.0;
      car.stint.temp = 88;
      car.stint.compound = wetness > 0.58 ? 'wet' : wetness > 0.12 ? 'intermediate' : 'slick_soft';
      car.stint.mode = 'attack';
      car.qualiPushTarget = 1;
      car.pushLapsDone = 0;
      car.completed = 0;
      car.startGap = 0;
      car.travel = 0;
      car.speedKmh = 0;
      car.pitLap = -1;
      car.lapStart = 0;
      car.qualiPhase = 'garage';
      car.shift = 0;
      car.latVel = 0;
      car.gridOffset = 0;
    }

    const ring = isNurburgringCircuit(line.circuit.circuitId);
    let nextRelease = 1;
    const sortedWaves = [...waves.keys()].sort((a, b) => a - b);
    for (const wave of sortedWaves) {
      const group = waves.get(wave)!;
      // Send quick cars first to avoid trapping a prototype or SP9 behind
      // a slower class on its only flyer. Reuse stalls after the whole wave.
      group.sort((a,b)=>ring ? a.entry!.qualifyingMs-b.entry!.qualifyingMs : b.box-a.box);
      group.forEach((car, idx) => {
        // Stalls are reused only after the previous car has cleared the box.
        car.releaseAtSec = ring ? nextRelease : wave * 28 + 1.0 + idx * 1.5;
        // Keep the GP field inside one outlap to clear the pit exit before
        // the first flying cars return. The longer layouts allow larger gaps.
        nextRelease += line.circuit.circuitId==='gp_strecke' ? 1.6 : 3;
        if (wave === 0 && this.route) {
          car.inGarage = false;
          const compound = (car.stint.compound === 'wet' || car.stint.compound === 'intermediate'
            ? car.stint.compound : 'slick_soft') as 'slick_soft' | 'intermediate' | 'wet';
          const visit: Visit = {
            plan: { series, changeTires: false, compound, refuelLiters: 0, repairAndCool: false },
            box: car.box,
            s: car.box,
            remaining: 0,
            served: true,
            reason: 'QUALI',
          };
          car.pit = visit;
          const d = this.route.place(car, visit);
          car.distanceM = d % length;
          car.travel = 0;
        } else {
          car.inGarage = true;
          car.pit = undefined;
          car.distanceM = 0;
          car.travel = 0;
        }
      });
    }
  }

  public finishQualifyingAndSeed(humanBestMs?: ReadonlyMap<string, number>): Grid {
    this.qualiChequered = true;
    const base = this.grid!;
    const aiTimesBySlot = new Map<number, number>();
    for (const car of this.cars) {
      if (car.entryIndex !== undefined && car.bestLap !== null && Number.isFinite(car.bestLap)) {
        aiTimesBySlot.set(car.entryIndex, car.bestLap * 1000);
      }
    }
    return applyQualifyingOrder(base, humanBestMs ?? new Map(), aiTimesBySlot);
  }

  private setDriver(car: GridCar, lap=car.completed) {
    const entry = car.entry;
    if (!entry) return;
    // Condense a six-hour rotation to the requested race distance, with whole-lap handovers.
    car.driver = this.grid?.rotate ? driverIndex(entry.minutes,this.laps,lap) : 0;
    const driver = entry.crew[car.driver];
    car.name = driver.tag;
    const variation = noise((this.grid?.seed ?? 0)+Number(entry.number)*41+car.completed*107);
    car.lapLoss = Math.max(0,entry.carLoss + driver.loss + (variation-.5)*2*driver.scatter);
    // One possible missed braking point per lap, fixed by driver and seed.
    // A poor release costs exit speed without moving the car sideways.
    const seed = (this.grid?.seed ?? 0)+Number(entry.number)*101+lap*317;
    const chance = {P:.025,G:.045,S:.085,B:.14}[driver.rating];
    car.mistakeAt = noise(seed+37)<chance ? (0.12 + .7*noise(seed+47))*car.stint.track.circuit.totalLengthM : undefined;
    car.style = createDriverStyle((this.grid?.seed ?? 0) + Number(entry.number) * 73 + car.driver * 19, driver.rating);
  }

  private setQualifyingDriver(car: GridCar) {
    const entry = car.entry;
    if (!entry || entry.crew.length === 0) return;
    let qIdx = 0;
    if (entry.division === 'LMGT3') {
      const silverIdx = entry.crew.findIndex(d => d.rating === 'S');
      if (silverIdx >= 0) {
        qIdx = silverIdx;
      } else {
        for (let i = 1; i < entry.crew.length; i++) {
          if (entry.crew[i].loss < entry.crew[qIdx].loss) qIdx = i;
        }
      }
    } else {
      for (let i = 1; i < entry.crew.length; i++) {
        if (entry.crew[i].loss < entry.crew[qIdx].loss) qIdx = i;
      }
    }
    car.driver = qIdx;
    const driver = entry.crew[qIdx];
    car.name = driver.tag;
    const variation = noise((this.grid?.seed ?? 0) + Number(entry.number) * 41 + 997);
    car.lapLoss = Math.max(0, entry.carLoss + driver.loss + (variation - 0.5) * 2 * driver.scatter);
    car.style = createDriverStyle((this.grid?.seed ?? 0) + Number(entry.number) * 73 + qIdx * 19, driver.rating);
  }

  private gridBlendWeight(car: GridCar, extraProgress = 0): number {
    if (this.rollingFormationActive) return 1;
    const blendDist =
      this.startFormat === 'rolling_3lights'
        ? Math.max(0, car.travel + extraProgress - (car.greenTravel ?? 0))
        : car.travel + extraProgress;
    return 1 - THREE.MathUtils.smoothstep(blendDist, 10, 120);
  }

  private pose(car: GridCar, line: AiTrack, moving = false): void {
    this.previousPosition.copy(car.worldPos);
    const weight = this.gridBlendWeight(car);
    const target = line.sample(car.distanceM, car.worldPos, car.up, car.gridOffset, weight, car.shift);
    line.sample(car.distanceM + 2, this.ahead, this.normal, car.gridOffset, weight, car.shift);
    this.trackFwdScratch.subVectors(this.ahead, car.worldPos).projectOnPlane(car.up).normalize();
    const moved = moving && car.worldPos.distanceToSquared(this.previousPosition) > 1e-8;
    if (moved) {
      // Derive heading from genuine forward travel only; clamp yaw deviation to ±12°
      // and smooth transitions so momentary holds never snap a car sideways.
      this.dispScratch.subVectors(car.worldPos, this.previousPosition).projectOnPlane(car.up);
      const fwdComp = this.dispScratch.dot(this.trackFwdScratch);
      if (fwdComp > 0.12) {
        this.trackSideScratch.crossVectors(car.up, this.trackFwdScratch).normalize();
        const maxLat = fwdComp * 0.3249; // tan(18 deg)
        const latComp = THREE.MathUtils.clamp(this.dispScratch.dot(this.trackSideScratch), -maxLat, maxLat);
        car.forward
          .copy(this.trackFwdScratch)
          .multiplyScalar(fwdComp)
          .addScaledVector(this.trackSideScratch, latComp)
          .normalize();
      } else if (car.forward.lengthSq() > 0.5) {
        car.forward.lerp(this.trackFwdScratch, 0.25).normalize();
      } else {
        car.forward.copy(this.trackFwdScratch);
      }
    } else {
      car.forward.copy(this.trackFwdScratch);
    }
    if (car.yawKick && moved) car.forward.applyAxisAngle(car.up, car.yawKick);
    car.headingRad = Math.atan2(car.forward.x, car.forward.z);
    car.offset = target.offset;
    car.curvature = target.curvature;
  }

  /**
   * Cycles FIA Race Flag status (Green -> Sector 1 -> Sector 2 -> Sector 3 -> Full Yellow -> Red -> Green).
   */
  public cycleFlag(): RaceFlagStatus {
    switch (this.flagStatus) {
      case RaceFlagStatus.GREEN:
        this.flagStatus = RaceFlagStatus.SECTOR_2_YELLOW;
        break;
      case RaceFlagStatus.SECTOR_2_YELLOW:
        this.flagStatus = RaceFlagStatus.SECTOR_1_YELLOW;
        break;
      case RaceFlagStatus.SECTOR_1_YELLOW:
        this.flagStatus = RaceFlagStatus.SECTOR_3_YELLOW;
        break;
      case RaceFlagStatus.SECTOR_3_YELLOW:
        this.flagStatus = RaceFlagStatus.FULL_YELLOW;
        break;
      case RaceFlagStatus.FULL_YELLOW:
        this.flagStatus = RaceFlagStatus.RED;
        break;
      case RaceFlagStatus.RED:
      default:
        this.flagStatus = RaceFlagStatus.GREEN;
        break;
    }
    console.log(`🏁 Race Flag Updated: ${this.flagStatus}`);
    return this.flagStatus;
  }

  private countLap(car:GridCar,length:number) {
      if (car.travel >= car.startGap + (car.completed+1)*length && car.finish===null) {
        car.completed++;
        car.lastLap = this.elapsed-car.lapStart;
        if (!car.invalidLap) car.bestLap = Math.min(car.lastLap,car.bestLap ?? Infinity);
        car.invalidLap = false;
        car.lapStart = this.elapsed;
        if (car.completed >= this.laps) car.finish = this.elapsed;
        else if (!car.pit) this.setDriver(car);
      }
  }

  public update(playerM: number, playerKmh: number, dt: number, playerOffset = 0, wetness = 0, peers: readonly Traffic[] = [], playerLaps = 0, flashing = false): void {
    if (!this.line || !Number.isFinite(dt) || dt <= 0) return;
    if (this.elapsed===0 && wetness>.2) {
      for(const car of this.cars) car.stint.compound=wetness>.58 ? 'wet' : 'intermediate';
    }
    // Bound the steering step on slow frames, including Spa frame spikes.
    if (dt > 1 / 30) {
      const n = Math.ceil(dt * 30);
      for (let i = 0; i < n; ++i) this.update(playerM, playerKmh, dt / n, playerOffset, wetness, peers, playerLaps, flashing);
      return;
    }
    this.elapsed += dt;
    const player: Traffic = {distanceM:playerM, speedKmh:playerKmh, offset:playerOffset,
      division:this.grid?.entries[this.grid.playerSlot].division, completed:playerLaps, flashing};
    const length = this.line.circuit.totalLengthM;
    let warnings=this.humanWarnings;
    for (const c of this.cars) {
      const onRoad=!c.pit && !c.inGarage && c.finish===null && !this.rollingFormationActive;
      c.condition.tick(dt,this.sectorAt(c.distanceM),c.speedKmh,onRoad,
        this.sessionMode==='race' && this.flagStatus===RaceFlagStatus.FULL_YELLOW);
      if (onRoad && c.condition.caution) warnings|=1<<(c.condition.caution-1);
    }
    this.applyWarnings(warnings);
    const weatherGrip = 1 - 0.32 * THREE.MathUtils.clamp(wetness,0,1);
    const isQuali = this.sessionMode === 'qualifying';
    if (isQuali && this.elapsed >= this.qualiDurationSec) this.qualiChequered = true;
    // Headless rolling-start auto-green when overall leader reaches end of Start Zone
    if (this.rollingFormationActive && !this.externalRollingControl && this.rollingProfile) {
      const leaderDistToLine = this.getOverallLeaderDistToLineM(playerM);
      if (leaderDistToLine >= -this.rollingProfile.accelZoneEndBackM) {
        this.releaseRollingGreen();
      }
    }
    const series = pitSeries(this.grid?.mode, this.line.category === 'f1');
    for (const car of this.cars) {
      const line = car.stint.track;
      const route = this.route;
      if (this.rollingFormationActive && this.rollingProfile) {
        // Strict 2x2 double-file formation pace following (no passing before Green)
        const speed = car.speedKmh / 3.6;
        const profile = line.sample(car.distanceM, this.ahead, this.normal);
        const paceMs = this.rollingProfile.paceSpeedKmh / 3.6;
        let target = Math.min(paceMs, profile.speed * 0.88);
        const followFormation = (distance: number, offset: number, kmh: number) => {
          const gap = (distance - car.distanceM + length) % length;
          if (gap <= 0 || gap > 30 || Math.abs(offset - car.offset) > 1.8) return;
          const lead = Math.max(0, kmh / 3.6);
          const room = Math.max(0, gap - 7.5);
          target = Math.min(target, Math.sqrt(lead * lead + 8 * room));
          if (gap < 8.5) target = Math.min(target, lead * 0.92);
        };
        followFormation(playerM, playerOffset, playerKmh);
        for (const peer of peers) followFormation(peer.distanceM,peer.offset,peer.speedKmh);
        for (const other of this.cars) {
          if (other !== car) followFormation(other.distanceM, other.offset, other.speedKmh);
        }
        const next = Math.max(0, Math.min(speed + 3.5 * dt, Math.max(speed - 6.0 * dt, target)));
        const meanSpeed = (speed + next) * 0.5;
        const progress = meanSpeed * dt / profile.pathScale;
        car.shift = 0;
        car.latVel = 0;
        car.move = 'line';
        car.braking = next < speed - 0.05;
        car.travel += progress;
        car.distanceM = (car.distanceM + progress) % length;
        car.spin = (car.spin + meanSpeed * dt / 0.34) % (2 * Math.PI);
        car.speedKmh = next * 3.6;
        this.pose(car, line, true);
        continue;
      }
      if (isQuali && route) {
        if (car.qualiPhase === 'parked') {
          car.speedKmh = 0;
          if (!car.inGarage && car.parkedAtSec !== undefined && (
            this.elapsed - car.parkedAtSec >= 3.0 ||
            this.cars.some(o => o !== car && o.inGarage && o.qualiPhase === 'garage' && o.box === car.box && (o.releaseAtSec ?? Infinity) <= this.elapsed)
          )) {
            car.inGarage = true;
            car.pit = undefined;
          }
          continue;
        }
        if (car.qualiPhase === 'garage') {
          if (car.inGarage) {
            if ((car.releaseAtSec ?? Infinity) > this.elapsed || this.qualiChequered) continue;
            const stallBusy = this.cars.some(o => o !== car && !o.inGarage && o.pit &&
              o.pit.s >= car.box - 12 && o.pit.s <= car.box + 10);
            if (stallBusy) continue;
            car.inGarage = false;
            const compound = (car.stint.compound === 'wet' || car.stint.compound === 'intermediate'
              ? car.stint.compound : 'slick_soft') as 'slick_soft' | 'intermediate' | 'wet';
            const visit: Visit = {
              plan: { series, changeTires: false, compound, refuelLiters: 0, repairAndCool: false },
              box: car.box,
              s: car.box,
              remaining: 0,
              served: true,
              reason: 'QUALI',
            };
            car.pit = visit;
            const d = route.place(car, visit);
            car.distanceM = d % length;
          }
          car.speedKmh = 0;
          if (this.qualiChequered) {
            car.qualiPhase = 'parked';
            car.parkedAtSec = this.elapsed;
            continue;
          }
          if ((car.releaseAtSec ?? 0) <= this.elapsed) {
            car.qualiPhase = 'release';
          } else {
            continue;
          }
        }
      }
      if (route && !car.pit && !car.inGarage) {
        if (isQuali && car.qualiPhase === 'inlap' && car.distanceM >= route.entry && car.distanceM < route.entry + 40) {
          const first = this.cars.reduce((s, c) =>
            (!c.inGarage && c.pit && c.pit.s < route.slow) ? Math.min(s, c.pit.s - 6) : s, Infinity);
          const s = Math.min(first, car.distanceM - route.entry);
          car.pitLap = car.completed;
          const compound = (car.stint.compound === 'wet' || car.stint.compound === 'intermediate'
            ? car.stint.compound : 'slick_soft') as 'slick_soft' | 'intermediate' | 'wet';
          car.pit = {
            plan: { series, changeTires: false, compound, refuelLiters: 0, repairAndCool: false },
            box: car.box,
            s,
            remaining: 2.0,
            served: false,
            reason: 'QUALI',
          };
          car.shift = 0;
          car.latVel = 0;
        } else if (!isQuali && car.completed !== car.pitLap && car.distanceM >= route.entry &&
          car.distanceM < route.entry + 15 && car.travel > car.startGap + 100) {
          car.pitLap = car.completed;
          const swap = !!(car.entry && this.grid?.rotate &&
            driverIndex(car.entry.minutes, this.laps, car.completed + 1) !== car.driver);
          const stop = strategy(car, this.laps, pitSeries(this.grid?.mode, line.category === 'f1'), wetness, swap);
          if (stop) {
            const first = this.cars.reduce((s, c) => (!c.inGarage && c.pit) ? Math.min(s, c.pit.s - 6) : s, Infinity);
            const s = Math.min(first, car.distanceM - route.entry);
            car.pit = { ...stop, box: car.box, s, served: false };
            car.shift = 0;
            car.latVel = 0;
          }
        }
      }
      if (route && car.pit) {
        if (car.condition.limits.reviewing) car.condition.limits.reset();
        const visit=car.pit;
        const served=visit.served;
        if(this.flagStatus!==RaceFlagStatus.RED) route.step(car,visit,this.cars,dt,wetness,player,peers);
        if (isQuali) {
          if (car.qualiPhase === 'inlap' && !served && visit.served) {
            car.qualiPhase = 'parked';
            car.parkedAtSec = this.elapsed;
            car.speedKmh = 0;
          } else if (car.qualiPhase === 'release' && !car.pit) {
            car.qualiPhase = 'outlap';
            car.startGap = 0;
            car.travel = car.distanceM;
            car.completed = 0;
          }
        } else {
          this.countLap(car,length);
          if(!served && visit.served) this.setDriver(car,car.pitLap+1);
        }
        continue;
      }
      if (car.inGarage) continue;
      const previousShift = car.shift;
      let speed = car.speedKmh / 3.6;
      const profile = line.sample(car.distanceM, this.ahead, this.normal);
      if (car.lateralKick || car.yawKick) {
        // Post-contact AI stabilization: clamp strictly inside track bounds and zero outward
        // kick near track edges so side contacts never slam AI cars into barriers.
        const trackBound = Math.max(2.0, profile.width * 0.5 - 1.35);
        const curBase = line.sample(
          car.distanceM,
          this.ahead,
          this.normal,
          car.gridOffset,
          this.gridBlendWeight(car)
        ).offset;
        const nextOff = curBase + car.shift + car.lateralKick * dt;
        const clampedOff = THREE.MathUtils.clamp(nextOff, -trackBound, trackBound);
        car.shift = clampedOff - curBase;
        const nearEdge = Math.abs(clampedOff) >= trackBound - 0.65;
        if (Math.abs(clampedOff) >= trackBound - 0.05 && Math.sign(car.lateralKick) === Math.sign(clampedOff)) {
          car.lateralKick = 0;
        }
        car.lateralKick *= Math.exp((nearEdge ? -7.5 : -4.8) * dt);
        car.yawKick *= Math.exp((nearEdge ? -6.5 : -4.8) * dt);
        if (Math.abs(car.lateralKick)<.02) car.lateralKick=0;
        if (Math.abs(car.yawKick)<.002) car.yawKick=0;
      }
      const stint = car.stint;
      let nearest = Math.abs(playerOffset) <= 7 ? (playerM-car.distanceM+length)%length : Infinity;
      const activeCars = this.nearbyRivals;
      activeCars.length = 0;
      for (const peer of peers) nearest = Math.min(nearest,(peer.distanceM-car.distanceM+length)%length);
      // One wrap-aware neighbourhood for passing, braking and both footprint checks.
      for (const other of this.cars) {
        if (other.inGarage || other.pit || other === car) continue;
        const gap = (other.distanceM-car.distanceM+length)%length;
        nearest = Math.min(nearest,gap);
        if (gap<=350 || length-gap<=65) activeCars.push(other);
        // Only actual longitudinal overlap with a substantial closing speed.
        // Most encounters are resolved by the footprint reservation below.
        if (gap<4.45 && Math.abs(car.offset-other.offset)<1.9 && this.grid?.contact &&
            car.finish===null && other.finish===null && car.speedKmh-other.speedKmh>14.4) {
          const kick=Math.min(8.5,(car.speedKmh-other.speedKmh)/7.2);
          if (car.condition.impact(-kick,0,this.sectorAt(car.distanceM),!isQuali)) {
            other.condition.impact(kick,0,this.sectorAt(other.distanceM));
            other.speedKmh+=kick*3.6;
            car.speedKmh-=kick*3.6;
            speed=car.speedKmh/3.6;
          }
        }
      }
      if (isQuali) {
        stint.mode = car.qualiPhase === 'push' ? 'attack' : car.qualiPhase === 'outlap' ? 'balanced' : 'save';
      } else {
        stint.decide(car.travel, nearest/Math.max(1,speed), wetness);
      }
      const commitment = 1/(1+car.lapLoss);
      const gripCommit = Math.pow(commitment, 1.35);
      const damage=car.condition;
      const powerCommit = damage.power/(1+car.lapLoss*0.45);
      const sector=this.sectorAt(car.distanceM);
      const yellow=this.flagStatus===RaceFlagStatus.FULL_YELLOW ||
        (this.flagStatus!==RaceFlagStatus.GREEN && this.flagStatus==='SECTOR_'+sector+'_YELLOW');
      const green=!yellow && this.flagStatus!==RaceFlagStatus.RED;
      damage.yellowStep(dt,yellow && !isQuali && car.finish===null);
      if (damage.penaltiesEnabled && yellow && !isQuali && car.finish===null) {
        const gap=(d:number)=>(d-car.distanceM+length*1.5)%length-length*.5;
        if (Math.abs(playerOffset)<7) damage.checkPass('player',gap(playerM),playerKmh);
        for(const peer of peers) if(peer.peerId) damage.checkPass(peer.peerId,gap(peer.distanceM),peer.speedKmh);
        for(const other of activeCars) if(other.finish===null)
          damage.checkPass(other.id,gap(other.distanceM),other.speedKmh);
      }
      const outside = Math.abs(car.offset) > profile.width / 2 + 1;
      if (outside) car.invalidLap = true;
      const limits = damage.limits;
      if (!isQuali && damage.penaltiesEnabled && this.grid?.limits !== false && car.finish === null &&
          (outside || limits.reviewing)) {
        const distance = car.completed * length + car.distanceM;
        if (Math.abs(playerOffset) < 7) limits.observe('player',playerLaps*length+playerM-distance,playerKmh);
        for (const peer of peers) if (peer.peerId)
          limits.observe(peer.peerId,(peer.completed ?? 0)*length+peer.distanceM-distance,peer.speedKmh);
        for (const other of this.cars) if (other !== car && other.finish === null &&
            !other.inGarage && !other.pit && !other.remotePit)
          limits.observe(other.id,other.completed*length+other.distanceM-distance,other.speedKmh);
        limits.tick(dt,outside,car.distanceM,line);
      }
      const isF1 = line.category === 'f1';
      const isHyper = line.vehicleClass === 'Hypercar' || line.vehicleClass === 'GTP';
      const isLmp2 = line.vehicleClass === 'LMP2';
      const isPush = isQuali && car.qualiPhase === 'push';
      // Scale fresh-soft trim relative to each class's real qualifying compound delta
      // (WEC/IMSA/GT3 do not run F1-level +7% super-soft qualifiers).
      const qualiGripBoost = isPush ? (isF1 ? 1.045 : isLmp2 ? 0.99 : isHyper ? 0.98 : 0.968) : 1;
      const qualiPowerBoost = isPush ? (isF1 ? 1.055 : isLmp2 ? 1.01 : isHyper ? 1.005 : 1.005) : 1;
      const qualiTopSpeedBoost = isPush && isF1 ? 1.03 : 1;
      const rainTyre=stint.compound==='wet' || stint.compound==='intermediate';
      const grip = (rainTyre ? .84+wetness*.04 : weatherGrip) * stint.grip * gripCommit * qualiGripBoost *
        damage.grip*(1-(damage.front*.16+damage.rear*.2)*Math.min(1,(speed/70)**2));
      const load = line.lateralLoad(speed,profile.bend,grip,profile.compression);
      const lastRate = car.latVel;
      const draft = this.grid ? racecraft(car,activeCars,player,dt,green,load,grip,this.elapsed,peers) : 0;
      const steeringLoad = (car.latVel - lastRate) / (dt * Math.max(1, 14 * grip));
      const longitudinal = Math.sqrt(Math.max(0, 1 - load*load - steeringLoad*steeringLoad));
      let target = Math.min(profile.speed * Math.sqrt(grip), line.topSpeed * qualiTopSpeedBoost / Math.cbrt(damage.drag));
      if (isPush && isF1 && !damage.severity && profile.speed >= line.topSpeed * 0.995) {
        target = line.topSpeed * qualiTopSpeedBoost;
      }
      if (isQuali) {
        if (car.qualiPhase === 'outlap') target *= 0.95;
        else if (car.qualiPhase === 'inlap') target *= 0.85;
      }
      if (damage.puncture>=0) target=Math.min(target,95/3.6);
      if (yellow) {
        target*=.75;
        if (car.move==='pass' || car.move==='defend') car.move='line';
      }
      if (car.move==='yield') target *= .97;
      if (!isQuali && car.mistakeAt !== undefined && car.distanceM >= car.mistakeAt &&
          car.travel>length*.1 && car.braking && speed>32 && car.move==='line' && nearest>20 &&
          this.flagStatus===RaceFlagStatus.GREEN && car.finish===null) {
        car.mistakeAt=undefined;
        car.recoveryUntil=this.elapsed+1.6;
      }
      if (car.recoveryUntil && this.elapsed<car.recoveryUntil)
        target *= 1-.105*Math.sin(Math.PI*(car.recoveryUntil-this.elapsed)/1.6);
      if (car.finish!==null) target = Math.min(target, 40);
      const offLine = Math.abs(car.shift);
      if (offLine > 1.25 && profile.bend > 0.004) target *= 1 - Math.min(0.055, (offLine - 1.25) * 0.018);
      if (this.flagStatus === RaceFlagStatus.RED) target = 0;
      if (this.flagStatus === RaceFlagStatus.FULL_YELLOW) target = Math.min(target,80/3.6);

      // True kinematic IDM-style following controller across the lap seam.
      // Avoids phantom braking / accordion traffic jams at high speed while still stopping behind stalled cars.
      const follow = (distance: number, offset: number, kmh: number) => {
        const gap = (distance-car.distanceM+length)%length;
        if (gap > 350 || Math.abs(offset)>7) return;
        if (Math.abs(offset-car.offset)>2.15 && !(yellow && kmh>=35 && gap>5)) return;
        // Allow an actively dodging car to carry momentum once pulling past the blocked line.
        if ((car.move === 'avoid' || car.move === 'pass') &&
            Math.abs(car.lane - offset) >= 2.4 && Math.abs(car.offset - offset) > 1.75 && gap > 11) return;
        const lead = Math.max(0, kmh/3.6);
        const room = Math.max(0, gap-6);
        const safeDecel = Math.max(6.5, line.braking*0.65)*grip;
        const kinematic = Math.sqrt(lead**2 + 2*safeDecel*room);
        const headway = car.move==='pass' || car.move==='avoid' ? 0.14 :
          (car.pursuitSec ?? 0) > .25 ? .18 : .28;
        const desiredGap = 5.8 + lead*headway;
        if (gap < desiredGap) {
          const matchLead = Math.max(0, lead - (desiredGap - gap)*1.35);
          target = Math.min(target, kinematic, matchLead);
        } else {
          target = Math.min(target, kinematic);
        }
      };
      follow(playerM,playerOffset,playerKmh);
      for (const peer of peers) follow(peer.distanceM,peer.offset,peer.speedKmh);
      for (const other of activeCars) {
        if (!other.inGarage && !other.pit && other !== car) follow(other.distanceM,other.offset,other.speedKmh);
      }
      const freeSpeed = speed + line.acceleration(speed,profile.grade,grip*longitudinal,stint.massRatio,stint.power*powerCommit*qualiPowerBoost*(1+draft))*dt;
      // The same tyres provide turning, drive and braking. Leave drag available at full lateral load.
      const brakeMod = 1 + (car.style?.brakeBias ?? 0);
      const deceleration = line.braking*brakeMod*grip*longitudinal + 2*(speed/line.topSpeed)**2;
      let next = Math.max(speed-deceleration*dt, Math.min(target,freeSpeed), 0);
      car.braking = next < Math.min(speed,freeSpeed) - 0.01;
      const meanSpeed = (speed + next) * 0.5;
      let progress = Math.sqrt(Math.max(0, meanSpeed ** 2 - car.latVel ** 2)) * dt / profile.pathScale;
      // Reserve footprints through a merge without single-frame lateral teleports or deadlocks.
      if (this.grid) {
        const roadMargin = aiRoadMargin(line.circuit.circuitId, profile.width);
        const bound = profile.width / 2 - roadMargin;
        const playerOnTrack = Math.abs(playerOffset) <= 7;
        let left = -Infinity, right = Infinity;
        const reserveAgainst = (otherDist: number, otherOff: number, otherKmh: number) => {
          const gap = (otherDist-car.distanceM+1.5*length)%length - .5*length;
          if (gap < -5.2 || gap > 5.4+progress) return;
          if (gap >= 4.5 && Math.abs(otherOff-car.offset)<2.45) {
            progress = Math.min(progress,Math.max(0,gap-5.25));
            next = Math.min(next,otherKmh/3.6);
          } else if (gap >= 0 && gap < 4.5 && Math.abs(otherOff-car.offset)<2.05) {
            progress = Math.min(progress, Math.max(0, gap - 4.4));
            next = Math.min(next,otherKmh/3.6);
          } else if (gap < 4.5) {
            if (car.offset <= otherOff) {
              right = Math.min(right, otherOff - 2.35);
              if (car.latVel > 0) car.latVel = 0;
            } else {
              left = Math.max(left, otherOff + 2.35);
              if (car.latVel < 0) car.latVel = 0;
            }
          }
        };
        if (playerOnTrack) reserveAgainst(playerM, playerOffset, playerKmh);
        for (const peer of peers) reserveAgainst(peer.distanceM,peer.offset,peer.speedKmh);
        for (const other of activeCars) {
          if (other.inGarage || other.pit || other===car) continue;
          reserveAgainst(other.distanceM, other.offset, other.speedKmh);
        }
        const base = line.sample(car.distanceM+progress,this.ahead,this.normal,car.gridOffset,
          this.gridBlendWeight(car, progress)).offset;
        // Also guard against the swinging racing line carrying car.offset laterally into a neighbor.
        if (left!==-Infinity || right!==Infinity) {
          const minAllowed = Math.max(-bound, left);
          const maxAllowed = Math.min(bound, right);
          const curr = THREE.MathUtils.clamp(base + car.shift, -bound, bound);
          if (minAllowed <= maxAllowed) {
            car.shift = THREE.MathUtils.clamp(curr, minAllowed, maxAllowed) - base;
          } else {
            car.shift = THREE.MathUtils.clamp(car.offset, -bound, bound) - base;
          }
        }
        const projOff = THREE.MathUtils.clamp(base + car.shift, -bound, bound);
        const guardProjection = (otherDist: number, otherOff: number, otherKmh: number) => {
          const gap = (otherDist-car.distanceM+1.5*length)%length - .5*length;
          const nextGap = gap - progress;
          if (gap >= 0 && nextGap < 4.95 && Math.abs(otherOff - projOff) < 2.35) {
            progress = Math.min(progress, Math.max(0, gap - 5.25));
            next = Math.min(next, otherKmh/3.6);
          }
        };
        if (playerOnTrack) guardProjection(playerM, playerOffset, playerKmh);
        for (const peer of peers) guardProjection(peer.distanceM,peer.offset,peer.speedKmh);
        for (const other of activeCars) {
          if (other.inGarage || other.pit || other===car) continue;
          guardProjection(other.distanceM, other.offset, other.speedKmh);
        }
        // Traffic constraints may stop a manoeuvre, never snap to the opposite lane.
        // Recompute at the actual progress after the longitudinal safety check.
        const actual = line.sample(car.distanceM + progress, this.ahead, this.normal, car.gridOffset,
          this.gridBlendWeight(car, progress));
        const rate = Math.min(car.move === 'avoid' ? 4.0 : 3.4, meanSpeed * (car.move === 'avoid' ? 0.17 : 0.14));
        const maxStep = (rate + Math.abs(car.lateralKick)) * dt;
        // When boxed in, hold a lane relative to the road. The reference line
        // itself can sweep several metres through the La Source braking zone.
        const alongside = left !== -Infinity || right !== Infinity;
        const origin = alongside ? car.offset - actual.offset : previousShift;
        const desired = left <= right ? THREE.MathUtils.clamp(actual.offset + car.shift, left, right) : car.offset;
        const shift = THREE.MathUtils.clamp(desired - actual.offset, origin - maxStep, origin + maxStep);
        const roadBound = actual.width / 2 - roadMargin;
        car.shift = THREE.MathUtils.clamp(actual.offset + shift, -roadBound, roadBound) - actual.offset;
        if (Math.abs(car.shift) < 1e-8) car.shift = 0;
      }
      // The outside of a hairpin is longer than the reference line. Measure the
      // proposed chord including steering, then fit it to this step's speed budget.
      const budget = (meanSpeed + Math.abs(car.lateralKick)) * dt;
      let ds = 0;
      for (let attempt = 0; attempt < 3; attempt++) {
        line.sample(car.distanceM + progress, this.ahead, this.normal, car.gridOffset,
          this.gridBlendWeight(car, progress), car.shift);
        ds = car.worldPos.distanceTo(this.ahead);
        if (ds <= budget + 0.001 || attempt === 2) break;
        const scale = budget / ds;
        progress *= scale;
        car.shift = previousShift + (car.shift - previousShift) * scale;
      }
      const throttle = next>=freeSpeed-.01 ? 1 : Math.min(1,.18+.82*(speed/line.topSpeed)**3);
      stint.advance(ds,load,car.braking,dt,speed,wetness,throttle);
      const prevDist = car.distanceM;
      car.travel += progress;
      car.distanceM = (car.distanceM + progress)%length;
      if (isQuali) {
        const crossedSf = prevDist > length - 500 && car.distanceM < 500;
        if (crossedSf) {
          if (car.qualiPhase === 'outlap') {
            car.invalidLap = false;
            car.qualiPhase = this.qualiChequered ? 'inlap' : 'push';
            car.lapStart = this.elapsed;
            car.stint.mode = 'attack';
            car.stint.tyreHealth = 1.0;
            car.stint.temp = 90;
          } else if (car.qualiPhase === 'push') {
            car.lastLap = this.elapsed - car.lapStart;
            if (!car.invalidLap && car.lastLap > 10) {
              car.bestLap = Math.min(car.lastLap, car.bestLap ?? Infinity);
            }
            car.invalidLap = false;
            car.completed++;
            car.pushLapsDone = (car.pushLapsDone ?? 0) + 1;
            car.lapStart = this.elapsed;
            if (car.pushLapsDone >= (car.qualiPushTarget ?? 1) || this.qualiChequered) {
              car.qualiPhase = 'inlap';
            }
          }
        }
      } else {
        this.countLap(car,length);
      }
      car.spin = (car.spin + ds/0.34) % (2*Math.PI);
      car.speedKmh = next*3.6;
      this.pose(car,line,true);
    }
  }

  /**
   * Returns nearby competitor cars within proximity range (e.g. 35 meters) for the in-cockpit Micro Radar.
   */
  public getNearbyCars(playerPos: THREE.Vector3, maxRadiusM = 35.0): NearbyCar[] {
    const nearby: NearbyCar[] = [];

    for (const car of this.cars) {
      if (car.inGarage) continue;
      const d = playerPos.distanceTo(car.worldPos);
      if (d <= maxRadiusM) {
        nearby.push({
          id: car.id,
          number: car.number,
          color: car.color,
          worldPos: car.worldPos.clone(),
          headingRad: car.headingRad,
          speedKmh: car.speedKmh,
        });
      }
    }

    return nearby;
  }
}
