import * as THREE from 'three';

// All facades share a small set of mipmapped textures. Light and sky
// reflections on glass still come from the scene's environment.
export function spaPanel(kind:'glazing'|'shutter'|'banner', textures:THREE.Texture[], circuitId='spa_francorchamps') {
  if(typeof document==='undefined') return null;
  const canvas=document.createElement('canvas');
  canvas.width=kind==='banner'?1024:512;
  canvas.height=kind==='banner'?64:128;
  const ctx=canvas.getContext('2d')!;
  function rect(fill:string,x:number,y:number,w:number,h:number) {
    ctx.fillStyle=fill;
    ctx.fillRect(x,y,w,h);
  }
  if(kind==='banner') {
    const isNurb = circuitId==='gp_strecke' || circuitId==='nordschleife' || circuitId==='24h';
    if(isNurb) {
      rect('#161b22',0,0,1024,64);
      rect('#c82424',0,54,1024,6);
      rect('#f0ece1',0,60,1024,4);
      ctx.font='italic 900 38px Helvetica, Arial, sans-serif';
      ctx.textAlign='center';
      ctx.fillStyle='#f6f3e8';
      const label = circuitId==='gp_strecke' ? 'NÜRBURGRING GP-STRECKE' : circuitId==='24h' ? 'NÜRBURGRING 24H' : 'NÜRBURGRING NORDSCHLEIFE';
      ctx.fillText(label,512,40);
      for(const edge of [36,904]) for(let i=0;i<3;i++) {
        ctx.save();
        ctx.translate(edge+28*i,10);
        ctx.transform(1,0,-.38,1,0,0);
        rect(['#1f2937','#c82424','#f0ece1'][i],0,0,20,32);
        ctx.restore();
      }
    } else {
      rect('#19232d',0,0,1024,64);
      rect('#e5b532',0,57,1024,7);
      rect('#d03434',0,52,1024,5);
      ctx.font='italic 900 38px Helvetica, Arial, sans-serif';
      ctx.textAlign='center';
      ctx.fillStyle='#f6f3e8';
      ctx.fillText('CIRCUIT DE SPA-FRANCORCHAMPS',512,40);
      for(const edge of [36,904]) for(let i=0;i<3;i++) {
        ctx.save();
        ctx.translate(edge+28*i,10);
        ctx.transform(1,0,-.38,1,0,0);
        rect(['#78848b','#efbf31','#d62d37'][i],0,0,20,32);
        ctx.restore();
      }
    }
  } else if(kind==='glazing') {
    const sky=ctx.createLinearGradient(0,0,0,128);
    sky.addColorStop(0,'#132531');
    sky.addColorStop(.22,'#537084');
    sky.addColorStop(.58,'#8fa7b1');
    sky.addColorStop(.6,'#395060');
    sky.addColorStop(1,'#1d2a36');
    ctx.fillStyle=sky;
    ctx.fillRect(0,0,512,128);
    for(let i=0;i<8;i++) {
      const x=64*i;
      rect('#0f1d29',x,0,4,128);
      rect('#abb5ba',x+4,0,2,128);
      rect('rgba(12,24,36,'+((i*5)%7)*.057+')',x+6,0,58,128);
      if(i%3!==0) rect('#dbdcca',x+15,24,34,2);
      rect('#26333b',x+6,93,58,3);
    }
    rect('#18242d',0,0,512,8);
    rect('#101c24',0,119,512,9);
    rect('#b8c2cc',0,116,512,3);
  } else {
    rect('#78838e',0,0,512,128);
    for(let i=0;i<128;i+=5) {
      rect('#39434b',0,i,512,1);
      rect('#9ca6ad',0,i+1,512,1);
    }
    for(let i=0;i<6;i++) rect('#253443',16+i*82,37,70,10);
    rect('#202932',0,122,512,6);
  }
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  map.wrapS=THREE.RepeatWrapping;
  map.anisotropy=4;
  textures.push(map);
  return map;
}
