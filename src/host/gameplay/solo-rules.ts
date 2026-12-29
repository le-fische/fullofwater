// Optional game rule. Count sustained excursions once, re-arm only after a clean return.
export class SoloLimits {
  private outside = 0;
  private inside = 0;
  private latched = false;
  strikes = 0;
  remaining = 0;

  tick(dt: number, beyondEdgeM: number, exempt: boolean): string {
    if (exempt) {
      this.outside = this.inside = 0;
      this.latched = true;
      return '';
    }
    if (beyondEdgeM <= 0) {
      this.outside = 0;
      this.inside += dt;
      if (this.inside >= .6) this.latched = false;
      return '';
    }
    this.inside = 0;
    this.outside = beyondEdgeM > 1.1 ? this.outside + dt : 0;
    if (this.latched || this.outside < .45) return '';
    this.latched = true;
    if (++this.strikes < 3) return 'TRACK LIMITS · '+this.strikes+' / 3';
    this.strikes = 0;
    this.remaining += 5;
    return 'TRACK LIMITS · 5s HALF THROTTLE ON STRAIGHTS';
  }

  throttle(request: number, dt: number, straight: boolean) {
    if (!straight || this.remaining<=0 || request<=.5) return request;
    this.remaining = Math.max(0,this.remaining-dt);
    return .5;
  }
}
