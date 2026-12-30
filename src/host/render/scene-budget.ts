// Only the internal HDR targets scale. The final grade, instruments and
// mirror composite still render to the full selected drawing buffer.
export class SceneBudget {
  scale=1;
  private elapsed=0;
  private frames=0;
  private slow=0;
  private stable=0;
  private cooldown=0;

  update(ms:number,active:boolean,dense:boolean):boolean {
    const before=this.scale;
    if(!active) {
      this.scale=1;
      this.cooldown=this.elapsed=this.frames=this.slow=this.stable=0;
      return before!==1;
    }
    if(ms<=0 || ms>100 || !Number.isFinite(ms)) return false;
    if(this.cooldown>0) {
      this.cooldown-=ms;
      return false;
    }
    this.elapsed+=ms;
    this.frames++;
    if(ms>19) this.slow++;
    if(this.elapsed<650) return false;
    const average=this.elapsed/this.frames;
    const late=this.slow/this.frames;
    this.elapsed=this.frames=this.slow=0;
    // Distinguish a vsync-limited 60 Hz screen from a sustained GPU stall.
    if(average>17.2 || (average>14 && late>.24)) {
      this.stable=0;
      this.scale=average>20 ? .76 : Math.max(.76,this.scale-.12);
    } else if(average<14 || (!dense && average<16.95 && late<.05)) {
      if(++this.stable>=5) {
        this.scale=Math.min(1,this.scale+.12);
        this.stable=0;
      }
    } else this.stable=0;
    if(before!==this.scale) this.cooldown=1400;
    return before!==this.scale;
  }
}
