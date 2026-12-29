// Offline only. Extract relative firing-order strengths, never phase or waveforms.
import fs from 'node:fs';
const families = JSON.parse(fs.readFileSync('public/assets/audio/manifest.json','utf8'));
const result = {};
for (const [family, bank] of Object.entries(families)) {
  const cylinders = family.includes('v10') ? 10 : family.includes('v8') ? 8 : 6;
  function measure({url, rpm}) {
    const wav = fs.readFileSync('public'+url);
    const start = wav.indexOf('data')+8, rate = wav.readUInt32LE(24);
    if (start < 8 || wav.readUInt16LE(22)!==1 || wav.readUInt16LE(34)!==16) throw Error(url);
    const n = wav.readUInt32LE(start-4)/2;
    const strengths = [1,2,3,4].map(order => {
      const step = Math.PI * rpm * cylinders * order / (60*rate);
      let power = 0;
      const size = Math.min(n, Math.round(rate * .08));
      for(let i=0; i+size<=n; i+=size) {
        let re=0, im=0;
        for(let j=0;j<size;j++) {
          const x=wav.readInt16LE(start+2*(i+j))*(1-Math.cos(2*Math.PI*j/size));
          re+=x*Math.cos(step*j);
          im+=x*Math.sin(step*j);
        }
        power+=re*re+im*im;
      }
      return Math.sqrt(power);
    });
    const norm = Math.hypot(...strengths);
    if (!(norm>0)) throw Error(url);
    return [rpm,...strengths.map(v=>Number((v/norm).toFixed(4)))];
  }
  result[family]={on:bank.onThrottleSamples.map(measure),off:bank.offThrottleSamples.map(measure)};
}
fs.writeFileSync('src/common/engine-orders.json',JSON.stringify(result,null,2)+'\n');
