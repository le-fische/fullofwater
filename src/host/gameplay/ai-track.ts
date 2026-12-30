import { nurburgringPace } from './nurburgring-pace';
import { Vector3, MathUtils } from 'three';
import type { CircuitCenterline } from '../streaming/centerline';
import type { VehicleCatalogEntry } from '../../common/vehicle-registry';
import { spaCornerLimit, spaLineFraction } from './spa-ai';
import {
  aiRoadMargin,
  isNurburgringCircuit,
  isSpaSpecCircuit,
  nurburgringLineFraction,
} from './nurburgring-ai';

// Uniform distance grid for lookahead. Source spline samples are not equally spaced.
export class AiTrack {
  readonly step: number;
  readonly nodes;
  readonly topSpeed: number;
  readonly braking: number;
  readonly dryMass: number;
  readonly fuelPerKm: number;
  readonly category: string;
  readonly vehicleClass: string;
  private readonly mechanicalGrip: number;
  private readonly aeroGrip: number;
  private readonly powerPerKg: number;
  private readonly traction: number;

  constructor(readonly circuit: CircuitCenterline, vehicle?: Pick<VehicleCatalogEntry, 'category' | 'specs'> & {class?:string}) {
    const spaSpec = isSpaSpecCircuit(circuit.circuitId);
    const isNurb = isNurburgringCircuit(circuit.circuitId);
    const cls = vehicle?.class ?? (vehicle?.category === 'f1' ? 'Formula 1' : vehicle?.category === 'prototype' ? 'Hypercar' : 'GT3');
    this.dryMass = vehicle?.specs.weightKg ?? 1242;
    this.category = vehicle?.category ?? 'gt';
    this.vehicleClass = cls;
    const formula = this.category === 'f1' || cls === 'Formula 1';
    const isHypercar = cls === 'Hypercar' || cls === 'GTP';
    const isLmp2 = cls === 'LMP2';
    const isLmp3 = cls === 'LMP3';
    const isGt4 = cls === 'GT4';
    const cornerFactor = formula ? 1.26 : isHypercar ? 1.075 : isLmp2 ? 1.06 : isLmp3 ? 1.03 : isGt4 ? 0.96 : 1.005;
    this.fuelPerKm = formula ? .31 : isHypercar || isLmp2 ? .56 : .58;
    this.mechanicalGrip = formula ? 19.4 : isHypercar ? 15.5 : isLmp2 ? 15.0 : isLmp3 ? 14.4 : isGt4 ? 13.0 : 14.2;
    this.aeroGrip = formula ? .0058 : isHypercar ? .00315 : isLmp2 ? .0029 : isLmp3 ? .0025 : isGt4 ? .0014 : .00205;
    this.braking = formula ? 18.5 : isHypercar ? 13.5 : isLmp2 ? 12.2 : isLmp3 ? 11.4 : isGt4 ? 9.8 : 10.6;
    this.traction = formula ? 12.2 : isHypercar ? 9.3 : isLmp2 ? 8.4 : isLmp3 ? 7.8 : isGt4 ? 6.9 : 7.55;
    const trim = nurburgringPace(circuit.circuitId, cls);
    if (trim) {
      this.mechanicalGrip *= trim.grip;
      this.aeroGrip *= trim.grip;
      this.braking *= trim.grip;
    }
    this.topSpeed = Math.min(vehicle?.specs.topSpeedKmh ?? 298, trim?.vmax ?? Infinity) / 3.6;
    this.powerPerKg = 735.5 * 0.9 * (vehicle?.specs.powerPS ?? 515) / (vehicle?.specs.weightKg ?? 1242);
    const { samples, totalLengthM } = circuit;
    const n = Math.ceil(totalLengthM / 2);
    if (!Number.isFinite(n) || n < 20 || samples.length < 3 || samples[0].distance !== 0)
      throw new Error('Invalid AI lap geometry');
    this.step = totalLengthM / n;
    samples.forEach((s, i) => {
      const next = samples[i+1]?.distance ?? totalLengthM;
      if (!(next > s.distance && s.trackWidth >= 6 && Number.isFinite(s.position.lengthSq())))
        throw new Error(`Invalid AI road at ${s.distance}m`);
    });
    let j = 0;
    const nodes = this.nodes = Array.from({ length: n }, (_, i) => {
      const d = i * this.step;
      while (j+1 < samples.length && samples[j+1].distance <= d) j++;
      const a = samples[j], b = samples[j+1] ?? samples[0];
      const t = (d - a.distance) / ((samples[j+1]?.distance ?? totalLengthM) - a.distance);
      const center = a.position.clone().lerp(b.position, t);
      return {
        center, position: center.clone(), side: a.binormal.clone().lerp(b.binormal,t).normalize(),
        up: a.normal.clone().lerp(b.normal,t).normalize(),
        width: MathUtils.lerp(a.trackWidth,b.trackWidth,t), offset: 0, speed: 0, curvature: 0, grade: 0, compression: 0, pathScale: 1, bend: 0,
      };
    });
    // Relax a closed polyline towards shorter chords within a conservative driving corridor.
    const tmp = new Vector3();
    if (spaSpec) {
      nodes.forEach((p,i) => {
        const margin = aiRoadMargin(circuit.circuitId, p.width);
        const frac = isNurb
          ? nurburgringLineFraction(circuit.circuitId, i*this.step, totalLengthM)
          : spaLineFraction(i*this.step, totalLengthM);
        p.offset = frac * Math.max(0.5, p.width/2 - margin);
        p.position.addScaledVector(p.side,p.offset);
      });
      // Reduce changes of direction over progressively shorter distances.
      // Keep each adjustment inside the road and close to the intended line.
      const anchors = nodes.map(p => p.offset);
      const bend = new Float64Array(n);
      for (const stride of [10, 5, 2, 1]) {
        for (let pass = 0; pass < 32; pass++) {
          for (let i = 0; i < n; i++) {
            const p = nodes[i];
            bend[i] = tmp.copy(nodes[(i+n-stride)%n].position)
              .add(nodes[(i+stride)%n].position).addScaledVector(p.position,-2).dot(p.side);
          }
          for (let i = 0; i < n; i++) {
            const p = nodes[i], bound = Math.max(0.5, p.width/2 - aiRoadMargin(circuit.circuitId, p.width));
            const delta = 2*bend[i] - bend[(i+n-stride)%n] - bend[(i+stride)%n];
            p.offset = MathUtils.clamp(p.offset + .06*delta,
              Math.max(-bound,anchors[i]-1.5), Math.min(bound,anchors[i]+1.5));
            p.position.copy(p.center).addScaledVector(p.side,p.offset);
          }
        }
      }
    } else {
      const offsets = new Float64Array(n);
      for (let pass = 0; pass < 60; pass++) {
        for (let i = 0; i < n; i++) {
          const p = nodes[i], bound = Math.min(2.4, p.width / 2 - 2);
          const chord = tmp.copy(nodes[(i+n-1)%n].position).lerp(nodes[(i+1)%n].position,0.5);
          offsets[i] = MathUtils.clamp(MathUtils.lerp(p.offset,chord.sub(p.center).dot(p.side),0.65),-bound,bound);
        }
        nodes.forEach((p,i) => p.position.copy(p.center).addScaledVector(p.side,p.offset = offsets[i]));
      }
    }
    const before = new Vector3(), after = new Vector3();
    nodes.forEach((p,i) => {
      before.subVectors(p.position,nodes[(i+n-4)%n].position).setY(0);
      after.subVectors(nodes[(i+4)%n].position,p.position).setY(0);
      p.curvature = Math.atan2(before.z*after.x-before.x*after.z,before.dot(after)) /
        Math.max(1,(before.length()+after.length())/2);
      const next = nodes[(i+1)%n];
      p.pathScale = next.position.distanceTo(p.position) / this.step;
      p.grade = (nodes[(i+4)%n].position.y - nodes[(i+n-4)%n].position.y) / (8*this.step);
    });
    const rawVCurv = new Float64Array(n);
    nodes.forEach((_p,i) => {
      rawVCurv[i] = (nodes[(i+6)%n].grade - nodes[(i+n-6)%n].grade) / (12*this.step);
    });
    // Average the path over a car's approach rather than reacting to individual mesh vertices.
    nodes.forEach((p,i) => {
      let bend = 0;
      for (let j = -10; j <= 10; j++) bend += nodes[(i+j+n)%n].curvature;
      const k = p.bend = Math.abs(bend/21);
      // Smooth vertical curvature over an asymmetric suspension-compression window (valley load persists up the climb).
      let vSum = 0;
      for (let j = -22; j <= 4; j++) vSum += rawVCurv[(i+j+n)%n];
      p.compression = MathUtils.clamp(vSum / 27, -0.0005, 0.0022);
      // v²/r <= mechanical grip (adjusted for vertical compression normal load) + speed-dependent downforce.
      const compGrip = (this.mechanicalGrip * Math.max(-0.0004, p.compression)) / 9.81;
      const lateralLimit = Math.sqrt(this.mechanicalGrip / Math.max(.0001,k - this.aeroGrip - compGrip));
      const limit = !isNurb && spaSpec ? spaCornerLimit(i*this.step) * cornerFactor : Infinity;
      p.speed = Math.min(this.topSpeed, limit, lateralLimit);
    });
    // Propagate braking limits backwards through start/finish. Acceleration is
    // integrated at runtime so cars recovering from traffic can use full power.
    for (let k = 0; k < n*2; k++) {
      const i = (2*n - 1 - k)%n, next = nodes[(i+1)%n];
      const p = nodes[i];
      const lateral = this.lateralLoad(next.speed,p.bend,1,p.compression);
      const deceleration = this.braking * Math.sqrt(1 - lateral*lateral);
      p.speed = Math.min(p.speed, Math.sqrt(next.speed**2 + 2*this.step*p.pathScale*deceleration));
    }
  }

  lateralLoad(speed: number, curvature: number, grip: number, compression = 0): number {
    const compFactor = Math.max(0.78, 1 + (speed * speed * compression) / 9.81);
    return Math.min(1, Math.abs(curvature)*speed**2 / ((this.mechanicalGrip * compFactor + this.aeroGrip*speed**2)*grip));
  }

  acceleration(speed: number, grade: number, grip: number, massRatio: number, throttle: number): number {
    const power = this.powerPerKg / Math.max(speed, 1);
    const resistance = this.powerPerKg / this.topSpeed * (speed / this.topSpeed)**2;
    return Math.min(this.traction * grip, (power*throttle - resistance)*massRatio) - 9.81 * grade;
  }

  sample(distance: number, position: Vector3, up: Vector3, gridOffset = 0, gridWeight = 0, shift = 0) {
    const n = this.nodes.length, x = distance / this.step, i = Math.floor(x), t = x-i;
    const a = this.nodes[(i%n+n)%n], b = this.nodes[((i+1)%n+n)%n];
    const bound = MathUtils.lerp(a.width,b.width,t)/2 - aiRoadMargin(this.circuit.circuitId, MathUtils.lerp(a.width,b.width,t));
    const offset = MathUtils.clamp(MathUtils.lerp(MathUtils.lerp(a.offset,b.offset,t),gridOffset,gridWeight)+shift,-bound,bound);
    position.copy(a.center).lerp(b.center,t).addScaledVector(a.side,(1-t)*offset).addScaledVector(b.side,t*offset);
    up.copy(a.up).lerp(b.up,t).normalize();
    return {
      offset,
      width: MathUtils.lerp(a.width,b.width,t),
      bend: MathUtils.lerp(a.bend,b.bend,t),
      grade: MathUtils.lerp(a.grade,b.grade,t),
      compression: MathUtils.lerp(a.compression,b.compression,t),
      pathScale: MathUtils.lerp(a.pathScale,b.pathScale,t),
      speed: MathUtils.lerp(a.speed,b.speed,t),
      curvature: MathUtils.lerp(a.curvature,b.curvature,t),
    };
  }
}
