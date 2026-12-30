import { SoloLimits } from './solo-rules';

// Normalized component losses. A wheel index follows the chassis order FL, FR, RL, RR.
// Inputs are impulse / mass in the struck car's axes (m/s), never closing speed.
export class RaceCarState {
  damageEnabled = true;
  penaltiesEnabled = true;

  front=0;
  rear=0;
  suspension=0;
  engine=0;
  puncture=-1;
  penalty=0;
  readonly limits=new SoloLimits();
  private cooldown=0;
  private warning=0;
  private sector=0;
  private stopped=0;
  private moved=false;
  private overLimit=0;
  private speeding=false;
  private watch?: Map<string,number>;
  private yellowClock=0;
  private passPenalized=false;

  // Track only rivals actually ahead when the yellow starts, allowing
  // drivers to return a position. Ignore stopped cars and pit traffic.
  yellowStep(dt:number,active:boolean) {
    if (!active || !this.penaltiesEnabled) {
      this.watch?.clear();
      this.yellowClock=0;
      this.passPenalized=false;
      return;
    }
    this.yellowClock+=dt;
    this.watch ??= new Map();
  }

  checkPass(id:string,gap:number,speed:number) {
    if (!this.watch || !this.yellowClock || this.passPenalized) return false;
    if (speed<35 || Math.abs(gap)>160) {
      this.watch.delete(id);
      return false;
    }
    const since=this.watch.get(id);
    if (gap>5) this.watch.set(id,0);
    else if (since!==undefined) {
      if (gap>=-5) this.watch.set(id,0);
      else if (!since) this.watch.set(id,this.yellowClock);
      else if (this.yellowClock-since>=2) {
        this.penalty+=5;
        this.passPenalized=true;
        return true;
      }
    }
    return false;
  }

  get caution() { return this.warning>0 ? this.sector : 0; }
  get seconds() { return this.penaltiesEnabled ? this.penalty+this.limits.remaining : 0; }
  get severity() { return Math.max(this.front,this.rear,this.suspension,this.engine); }
  get repairSeconds() { return Math.ceil(4*this.front+5*this.rear+9*this.suspension+12*this.engine); }
  get drag() { return 1+.17*this.front+.22*this.rear; }
  get power() { return 1-.55*this.engine; }
  get grip() { return (1-.32*this.suspension)*(this.puncture>=0 ? .67 : 1); }
  get summary() {
    const parts=[];
    if (this.puncture>=0) parts.push(['FL','FR','RL','RR'][this.puncture]+' PUNCTURE');
    if (this.front) parts.push('FRONT '+Math.round(this.front*100)+'%');
    if (this.rear) parts.push('REAR '+Math.round(this.rear*100)+'%');
    if (this.suspension) parts.push('SUSP '+Math.round(this.suspension*100)+'%');
    if (this.engine) parts.push('ENGINE '+Math.round(this.engine*100)+'%');
    return parts.join(' · ');
  }

  impact(forward:number,side:number,sector:number,atFault=false) {
    const dv=Math.hypot(forward,side);
    if (!Number.isFinite(dv) || dv<2 || this.cooldown>0) return false;
    this.cooldown=.75;
    const loss=Math.min(1,(dv-1.5)/10);
    const lateral=Math.abs(side)>Math.abs(forward)*.75;
    // Contact still produces a caution and can carry a sporting penalty.
    if (dv>=4) {
      this.sector=sector;
      this.warning=6;
      if (this.penaltiesEnabled && atFault && !lateral && forward<0) this.penalty+=5;
    }
    if (!this.damageEnabled) return true;
    if (lateral) {
      this.suspension=Math.min(1,this.suspension+loss);
      if (dv>=6) this.puncture=(forward>0 ? 2 : 0)+(side<0 ? 1 : 0);
    } else if (forward<0) this.front=Math.min(1,this.front+loss);
    else this.rear=Math.min(1,this.rear+loss);
    if (dv>7) this.engine=Math.min(1,this.engine+(dv-7)*.09);
    return true;
  }

  tick(dt:number,sector:number,speed:number,onRoad:boolean,fullYellow=false) {
    this.cooldown=Math.max(0,this.cooldown-dt);
    this.warning=Math.max(0,this.warning-dt);
    if (speed>40 && onRoad) this.moved=true;
    this.stopped=this.moved && onRoad && speed<12 ? this.stopped+dt : 0;
    if (this.stopped>1.5) {
      this.sector=sector;
      this.warning=3;
    }
    if (!this.penaltiesEnabled || !fullYellow || !onRoad) {
      this.overLimit=0;
      this.speeding=false;
    } else {
      this.overLimit=speed>85 ? this.overLimit+dt : 0;
      if (!this.speeding && this.overLimit>6) {
        this.penalty+=5;
        this.speeding=true;
        return true;
      }
    }
    return false;
  }

  service(tyres:boolean,repair:boolean) {
    if (tyres) this.puncture=-1;
    if (repair) this.front=this.rear=this.engine=this.suspension=0;
  }

  // Four 7-bit percentages and a 3-bit wheel code, sent only for affected cars.
  pack() {
    return Math.round(this.front*100)+128*Math.round(this.rear*100)+16384*Math.round(this.suspension*100)+
      2097152*Math.round(this.engine*100)+268435456*(this.puncture+1);
  }
  unpack(code:number) {
    if (!this.damageEnabled) code=0;
    this.front=(code&127)/100;
    this.rear=((code>>>7)&127)/100;
    this.suspension=((code>>>14)&127)/100;
    this.engine=((code>>>21)&127)/100;
    this.puncture=(code>>>28)-1;
  }
}

export function validDamage(code:number) {
  return Number.isSafeInteger(code) && code>=0 && code<5*268435456 &&
    (code&127)<=100 && ((code>>>7)&127)<=100 && ((code>>>14)&127)<=100 && ((code>>>21)&127)<=100;
}
