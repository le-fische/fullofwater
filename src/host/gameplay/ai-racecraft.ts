import { FLASH_DURATION } from './headlight-flash';
import { aiRoadMargin } from './nurburgring-ai';
import type { GridCar } from './competition-field';
import { noise, type Rating } from './ai-grid';
import { MathUtils } from 'three';

export type Move = 'line' | 'pass' | 'defend' | 'yield' | 'avoid';
export interface Traffic {
  distanceM: number;
  offset: number;
  speedKmh: number;
  division?: string;
  completed?: number;
  peerId?: string;
  flashing?: boolean;
  flashUntil?: number;
}

const paceGroup: Record<string, number> = { SP9:2, SP10:1, GTP:3, Hypercar:3, LMP2:2, LMGT3:1, GTD:1, 'GTD PRO':1 };

function hasPriority(car: GridCar, other: Traffic) {
  const division = 'entry' in other ? (other as GridCar).entry?.division : other.division;
  const own = paceGroup[car.entry?.division ?? ''];
  const rival = paceGroup[division ?? ''];
  if (own && rival && own !== rival) return rival > own;
  // Avoid a false blue flag when two cars straddle the timing line.
  return (other.completed ?? 0) - car.completed >= (other.distanceM > car.distanceM ? 0 : 1);
}

export interface DriverStyle {
  lineBiasM: number;      // steady lateral preference (-0.62..+0.62 m)
  apexShiftM: number;     // early (-8m) vs late (+8m) apex sampling bias
  kerbCommit: number;     // 0.85..1.00 apex commitment
  wanderAmpM: number;     // organic human micro-wander (0.07..0.24 m)
  wanderFreq1: number;    // ~0.42..0.72 rad/s
  wanderFreq2: number;    // ~0.95..1.45 rad/s
  wanderPhase1: number;
  wanderPhase2: number;
  aggression: number;     // 0.25..0.95 overtake/defend assertiveness
  brakeBias: number;      // -0.025..+0.025 braking marker variation
}

const DEFAULT_STYLE: DriverStyle = {
  lineBiasM: 0,
  apexShiftM: 0,
  kerbCommit: 0.96,
  wanderAmpM: 0.1,
  wanderFreq1: 0.55,
  wanderFreq2: 1.15,
  wanderPhase1: 0,
  wanderPhase2: 1.7,
  aggression: 0.6,
  brakeBias: 0,
};

export function createDriverStyle(seed: number, rating: Rating = 'G'): DriverStyle {
  const biasRange = rating === 'P' ? 0.38 : rating === 'G' ? 0.46 : rating === 'S' ? 0.54 : 0.62;
  const wanderBase = rating === 'P' ? 0.07 : rating === 'G' ? 0.12 : rating === 'S' ? 0.17 : 0.22;
  const kerbMin = rating === 'P' ? 0.94 : rating === 'G' ? 0.91 : rating === 'S' ? 0.88 : 0.85;
  const kerbMax = rating === 'P' ? 1.00 : rating === 'G' ? 0.98 : rating === 'S' ? 0.96 : 0.94;
  return {
    lineBiasM: (noise(seed + 1.1) * 2 - 1) * biasRange,
    apexShiftM: (noise(seed + 2.3) * 2 - 1) * 8.0,
    kerbCommit: MathUtils.lerp(kerbMin, kerbMax, noise(seed + 3.7)),
    wanderAmpM: wanderBase + noise(seed + 5.1) * 0.04,
    wanderFreq1: 0.42 + noise(seed + 7.3) * 0.30,
    wanderFreq2: 0.95 + noise(seed + 11.7) * 0.50,
    wanderPhase1: noise(seed + 13.9) * Math.PI * 2,
    wanderPhase2: noise(seed + 17.3) * Math.PI * 2,
    aggression: 0.25 + noise(seed + 19.7) * 0.70,
    brakeBias: (noise(seed + 23.1) * 2 - 1) * 0.025,
  };
}

// Hold a chosen side until clear. Lapped and slower-class traffic cannot defend.
export function racecraft(
  car: GridCar,
  cars: GridCar[],
  player: Traffic,
  dt: number,
  green: boolean,
  load: number,
  grip: number,
  elapsed = 0,
  peers: readonly Traffic[] = []
) {
  const line = car.stint.track, length = line.circuit.totalLengthM;
  const style = car.style ?? DEFAULT_STYLE;
  const playerOnTrack = Math.abs(player.offset) <= 7;
  let frontInLane: Traffic | undefined, frontAny: Traffic | undefined, rear: Traffic | undefined;
  let aheadInLane = 65, aheadAny = 65, behind = 45;
  const nearby = (other: Traffic) => {
    if (other === car || Math.abs(other.offset) > 7) return;
    const d = (other.distanceM - car.distanceM + length) % length;
    if (d < aheadAny) { aheadAny = d; frontAny = other; }
    if (d < aheadInLane && Math.abs(other.offset - car.offset) < 2.65) { aheadInLane = d; frontInLane = other; }
    if (length - d < behind) {
      const rearDist = length - d;
      if (!rear || Math.abs(other.offset - car.offset) < 3.2 || rearDist < behind - 8) {
        behind = rearDist;
        rear = other;
      }
    }
  };
  if (playerOnTrack) nearby(player);
  for (const peer of peers) nearby(peer);
  for (const other of cars) {
    if (other.pit || other.inGarage) continue;
    nearby(other);
  }
  const nodeIdx = Math.floor(car.distanceM / line.step) % line.nodes.length;
  const node = line.nodes[nodeIdx];
  const nextNode = line.nodes[(nodeIdx + 1) % line.nodes.length];
  const frac = (car.distanceM / line.step) - Math.floor(car.distanceM / line.step);
  const baseOffset = MathUtils.lerp(node.offset, nextNode.offset, frac);
  const bound = node.width / 2 - aiRoadMargin(line.circuit.circuitId, node.width);

  const clearSide = (lane: number) => {
    const blocks = (o: Traffic) => {
      if (Math.abs(o.offset) > 7) return false;
      const d = (o.distanceM - car.distanceM + length) % length;
      const closing = (o.speedKmh-car.speedKmh)/3.6;
      return o !== car && (d < 18 + Math.max(0,-closing)*.6 || length - d < 12 + Math.max(0,closing)*.8) && Math.abs(o.offset - lane) < 2.55;
    };
    return (!playerOnTrack || !blocks(player)) && !peers.some(blocks) && !cars.some(o => !o.pit && !o.inGarage && blocks(o));
  };

  const ahead = frontInLane ? aheadInLane : aheadAny;
  const closing = frontInLane ? car.speedKmh - frontInLane.speedKmh : 0;
  const draft = green && frontInLane && aheadInLane > 5 && aheadInLane < 52 && Math.abs(frontInLane.offset - car.offset) < 2.4
    ? 0.08 * (1 - aheadInLane / 52) : 0;

  // A flash communicates intent. Only faster classes and lapping cars
  // gain courtesy. Same-class rivals can still defend, with a proactive
  // response from assertive drivers on straights.
  const racing = green && !car.qualiPhase && car.finish === null && car.travel > 100;
  const straight = node.bend < .004 && load < .68;
  const signalled = racing && rear && behind > 6 && behind < 45 &&
    Math.abs(rear.offset-car.offset) < 2.65 && rear.speedKmh > 55 &&
    (rear.flashing || (rear.flashUntil ?? 0) > elapsed);
  const pressure = signalled && straight && rear && rear.speedKmh >= car.speedKmh-2;
  if (pressure && rear && hasPriority(car,rear) &&
      (car.move==='line' || car.move==='defend' ||
       (car.move==='yield' && elapsed >= (car.courtesyUntil ?? 0)))) {
    car.move='yield';
    car.lane=car.offset;
    car.hold=2.4;
    // Open space on our own side only. Never cross the approaching car's nose.
    const side = Math.sign(car.offset || baseOffset || 1);
    const lane = side * bound * .83;
    if (behind>13 && side*(car.offset-rear.offset)>=0 && clearSide(lane)) {
      car.lane=lane;
      car.courtesyUntil=elapsed+1.8;
    }
  }

  // Only follow a human closely when the next lane is actually occupied
  // by that driver. Preserve braking distance and back out at corner entry.
  const pursuing = racing && straight && !!frontInLane &&
    (frontInLane === player || !!frontInLane.peerId) && car.speedKmh>70 &&
    frontInLane.speedKmh>55 && aheadInLane>6 && aheadInLane<42 &&
    closing>=-2 && closing<65 && !car.braking && car.move!=='yield';
  car.pursuitSec = pursuing ? (car.pursuitSec ?? 0)+dt : 0;
  if (pursuing && line.category!=='f1' && elapsed >= (car.nextFlashAt ?? 0) &&
      (closing>4 || car.move==='pass' || car.pursuitSec>.65) &&
      (aheadInLane<28 || closing>10)) {
    car.flashUntil=elapsed+FLASH_DURATION;
    car.nextFlashAt=elapsed+12+10*(1-style.aggression);
  }

  car.hold -= dt;
  if (car.hold <= 0 && car.move !== 'line') {
    if (ahead < 10 || behind < 10 || (car.move === 'avoid' && frontInLane && aheadInLane < 18)) car.hold = 0.35;
    else { car.move = 'line'; car.hold = 1.4; }
  }

  // Active corner & straight hazard avoidance for slow, braking, or stalled cars (player or AI).
  const isHazard = car.travel > 35 && frontInLane && (green || frontInLane.speedKmh<35) && aheadInLane > 3.5 && aheadInLane < 48 && (
    frontInLane.speedKmh < Math.min(58, node.speed * 3.6 * 0.58) ||
    closing > 14 ||
    (closing > 5 && aheadInLane < 34) ||
    (frontInLane.speedKmh < node.speed * 3.6 * 0.78 && aheadInLane < 38)
  );
  if (isHazard && frontInLane) {
    const hazard = frontInLane;
    const alreadyClear = car.move === 'avoid' && Math.abs(car.lane - hazard.offset) >= 2.55 && clearSide(car.lane);
    if (!alreadyClear) {
      const candidates = [
        hazard.offset + 2.95,
        hazard.offset - 2.95,
        bound * 0.80,
        -bound * 0.80,
        0,
      ].filter(lane => Math.abs(lane) <= bound && Math.abs(lane - hazard.offset) >= 2.50 && clearSide(lane));
      if (candidates.length > 0) {
        let bestLane = candidates[0];
        let bestScore = -Infinity;
        for (const lane of candidates) {
          let blockedAhead = 0;
          const checkBlock = (o: Traffic) => {
            if (o === car || o === hazard || Math.abs(o.offset) > 7) return;
            const d = (o.distanceM - car.distanceM + length) % length;
            if (d > 0 && d < 55 && Math.abs(o.offset - lane) < 2.5) blockedAhead += (55 - d) * 0.12;
          };
          if (playerOnTrack) checkBlock(player);
          for (const peer of peers) checkBlock(peer);
          for (const o of cars) if (!o.pit && !o.inGarage) checkBlock(o);
          const roomFromHazard = Math.min(4.0, Math.abs(lane - hazard.offset));
          const edgeMargin = Math.min(2.0, bound - Math.abs(lane));
          const swingPenalty = Math.abs(lane - car.offset) * 0.25;
          const score = roomFromHazard * 2.0 + edgeMargin * 0.6 - blockedAhead - swingPenalty;
          if (score > bestScore) { bestScore = score; bestLane = lane; }
        }
        car.move = 'avoid';
        car.lane = bestLane;
        car.hold = 1.5;
      }
    }
  }

  // Qualifying out-lap / in-lap courtesy: move cleanly off line for fast approaching player or push-lap cars.
  if (green && rear && (car.qualiPhase === 'outlap' || car.qualiPhase === 'inlap') &&
      behind < 60 && rear.speedKmh > car.speedKmh + 6 && car.move === 'line') {
    const isPlayerBehind = (playerOnTrack && rear === player) || !!rear.peerId;
    const rival = cars.find(c => c === rear);
    if (isPlayerBehind || rival?.qualiPhase === 'push' || (rival && rival.stint.track.topSpeed > line.topSpeed + 2)) {
      const side = bound * 0.78 * (baseOffset >= 0 ? -1 : 1);
      car.move = 'yield';
      car.lane = clearSide(side) ? side : car.offset;
      car.hold = 2.0;
    }
  }

  // Faster-class traffic can arrive before the next straight. Hold a predictable
  // line through the corner instead of setting up a defence or changing sides.
  if (green && rear && behind < 45 && car.travel > 100 && car.move === 'line' && rear.speedKmh > car.speedKmh + 2) {
    if (hasPriority(car, rear)) {
      car.move = 'yield';
      car.lane = car.offset;
      car.hold = 1.5;
    }
  }

  // Recheck an intended lane before committing. If a third car closes the
  // door, follow the current line under braking instead of cutting across it.
  if (car.move === 'pass' && ahead > 7 && Math.abs(car.offset-car.lane)>1 &&
      (!clearSide(car.lane) || !green || load > .9)) {
    car.move = 'line';
    car.hold = 1.25;
    car.lane = car.offset;
  }

  const passWindow = Math.abs(node.bend) < 0.0065 && (node.speed > car.speedKmh / 3.6 - 1.5 || closing > 3.0);
  if (green && car.travel > 85 && passWindow && car.move === 'line' && car.hold <= 0) {
    const targetFront = frontInLane ?? (frontAny && Math.abs(frontAny.offset - car.offset) < 3.4 ? frontAny : undefined);
    const targetAhead = targetFront === frontInLane ? aheadInLane : aheadAny;
    const targetClosing = targetFront ? car.speedKmh - targetFront.speedKmh : 0;
    if (targetFront && targetAhead > 5.5 && targetAhead < 52 &&
        (targetClosing > 1.5 || targetFront.speedKmh < node.speed * 3.6 * 0.85) && car.speedKmh > 20) {
      const upcoming = line.nodes[Math.floor((car.distanceM + 90) % length / line.step) % line.nodes.length];
      const leftRoom = bound - targetFront.offset;
      const rightRoom = bound + targetFront.offset;
      let preferred: number;
      if (upcoming.bend > 0.004 && Math.abs(upcoming.curvature) > 0.002) {
        const inside = Math.sign(upcoming.curvature) * bound * 0.72;
        preferred = (inside > 0 ? leftRoom : rightRoom) >= 3.0 ? inside : (leftRoom >= rightRoom ? bound * 0.76 : -bound * 0.76);
      } else {
        preferred = leftRoom >= rightRoom ? bound * 0.76 : -bound * 0.76;
      }
      const fallback = -preferred;
      const lane = clearSide(preferred) ? preferred : (clearSide(fallback) ? fallback : null);
      if (lane !== null) {
        car.move = 'pass'; car.lane = lane; car.hold = 3.8;
      }
    } else if (rear && behind > 12 && behind < 32 && (pressure || rear.speedKmh > car.speedKmh + 3 - style.aggression * 1.5)) {
      const rival = cars.find(c => c === rear);
      const yieldLine = hasPriority(car, rear);
      if (yieldLine) {
        car.move = 'yield'; car.lane = car.offset; car.hold = 2.5;
      } else if ((!car.entry || (rival?.entry?.division ?? rear.division) === car.entry.division) && rival?.move !== 'pass' && car.stint.mode !== 'save' && style.aggression > 0.35) {
        const lane = Math.sign(line.nodes[Math.floor((car.distanceM + 100) % length / line.step) % line.nodes.length].curvature) * 1.4;
        if (clearSide(lane)) { car.move = 'defend'; car.lane = lane; car.hold = 3.0; }
      }
    }
  }

  // Human-like continuous line preference (relative to interpolated racing line to avoid 2m quantization jitter).
  const cornerWeight = MathUtils.clamp(Math.abs(node.bend) / 0.008, 0, 1);
  const biasPart = style.lineBiasM * (1 - 0.62 * cornerWeight);
  const kerbPart = (style.kerbCommit - 1) * baseOffset * cornerWeight;
  const apexIdx = Math.floor(((car.distanceM + style.apexShiftM + length) % length) / line.step) % line.nodes.length;
  const apexNextIdx = (apexIdx + 1) % line.nodes.length;
  const apexSampled = MathUtils.lerp(line.nodes[apexIdx].offset, line.nodes[apexNextIdx].offset, frac);
  const apexPart = MathUtils.clamp((apexSampled - baseOffset) * 0.45 * cornerWeight, -0.85, 0.85);
  const wanderRaw = (Math.sin(elapsed * style.wanderFreq1 + style.wanderPhase1) * 0.65 +
    Math.sin(elapsed * style.wanderFreq2 + style.wanderPhase2) * 0.35) * style.wanderAmpM;
  const tyreWash = car.stint.tyreHealth < 0.55 && load > 0.70
    ? -Math.sign(node.curvature) * (0.55 - car.stint.tyreHealth) * 0.85 * Math.min(1, (load - 0.65) * 3)
    : 0;

  // A slower class stays predictable through a corner. Do not steer to
  // a fixed lateral coordinate while the racing line moves underneath it.
  const givingRoom = straight && green && elapsed < (car.courtesyUntil ?? 0) &&
    Math.abs(car.offset-car.lane) < bound && clearSide(car.lane);
  const holdLine = car.move === 'yield' && !car.qualiPhase && !givingRoom;
  let target = (car.move === 'line' || holdLine) ? baseOffset + biasPart + kerbPart + apexPart + wanderRaw + tyreWash : car.lane;
  let pushedByNeighbor = false;
  // Leave genuine racing room side-by-side for both AI rivals and the human player.
  const checkAlongside = (other: Traffic) => {
    const gap = Math.abs((other.distanceM - car.distanceM + 1.5 * length) % length - 0.5 * length);
    if (gap < 6.4 && Math.abs(other.offset - car.offset) < 2.90) {
      pushedByNeighbor = true;
      if (car.offset <= other.offset) target = Math.min(target, other.offset - 2.50);
      else target = Math.max(target, other.offset + 2.50);
    }
  };
  if (playerOnTrack) checkAlongside(player);
  for (const peer of peers) checkAlongside(peer);
  for (const other of cars) {
    if (other === car || other.pit || other.inGarage) continue;
    checkAlongside(other);
  }
  if (pushedByNeighbor || car.move === 'avoid') {
    if (car.move === 'line') {
      target = MathUtils.clamp(target - wanderRaw, -bound, bound);
    }
  }
  target = MathUtils.clamp(target, -bound, bound);

  // Integrate motion relative to the moving line. Never subtract a quantised
  // node offset from the interpolated pose (that added a jump every 2 m).
  const speed = car.speedKmh / 3.6;
  const urgent = car.move === 'avoid' || pushedByNeighbor;
  const maxRate = urgent ? Math.min(4.0, speed * 0.17) : Math.min(3.4, speed * 0.14);
  const gain = urgent ? 3.1 : 2.4;
  const reserve = Math.sqrt(Math.max(0, 1 - load * load));
  const maxAccel = Math.min(urgent ? 6.2 : 5.5, (urgent ? 6.8 : 6) * grip * reserve);
  const preferredShift = MathUtils.clamp(baseOffset + biasPart + kerbPart + apexPart + wanderRaw + tyreWash, -bound, bound) - baseOffset;
  const error = ((car.move === 'line' || holdLine) && !pushedByNeighbor) ? preferredShift - car.shift : target - car.offset;
  const desired = MathUtils.clamp(error * gain, -maxRate, maxRate);
  car.latVel += MathUtils.clamp(desired - car.latVel, -maxAccel * dt, maxAccel * dt);
  car.latVel = MathUtils.clamp(car.latVel, -maxRate, maxRate);
  car.shift += car.latVel * dt;
  if (Math.abs(car.shift) < 0.0001 && Math.abs(car.latVel) < 0.001) car.shift = car.latVel = 0;
  return draft;
}
