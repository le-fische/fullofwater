// Recent WebRTC pose loss, excluding relay traffic. Count late unordered
// arrivals once, without feeding stale poses to the physics interpolator.
export class PoseLoss {
  private seen=new Uint8Array(128);
  private newest=0;
  private count=0;
  private received=0;
  private lastMs=0;
  observe(sequence:number,ms:number) {
    const advance=(sequence-this.newest)>>>0;
    if (!this.count || ms-this.lastMs>3000 || (advance>=128 && advance<0x80000000)) {
      this.seen.fill(0);
      this.newest=sequence;
      this.received=0;
      this.count=1;
    } else if (advance<128) {
      for(let i=1;i<=advance;i++) {
        const slot=(this.newest+i)&127;
        this.received-=this.seen[slot];
        this.seen[slot]=0;
      }
      this.count=Math.min(128,this.count+advance);
      this.newest=sequence;
    } else if (((this.newest-sequence)>>>0)>=this.count) return;
    const slot=sequence&127;
    if (!this.seen[slot]) { this.seen[slot]=1; this.received++; }
    this.lastMs=ms;
  }
  percent(ms:number) {
    return this.count<20 || ms-this.lastMs>3000 ? undefined : 100*(this.count-this.received)/this.count;
  }
}
