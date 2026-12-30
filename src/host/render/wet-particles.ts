import * as THREE from 'three';
import type { WeatherSnapshot } from '../../common/weather-system';
import type { GraphicsQualityPreset } from './graphics-settings';

const rainCapacity = 7400;
const sprayCapacity = 960;
const quad = () => {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setIndex([0,1,2,0,2,3]);
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0, 1,-1,0, 1,1,0, -1,1,0],3));
  geo.instanceCount = 0;
  return geo;
};

function makeRain() {
  const geo = quad();
  const seeds = new Float32Array(rainCapacity*4);
  for (let i=0;i<seeds.length;i++) seeds[i]=Math.random();
  geo.setAttribute('seed',new THREE.InstancedBufferAttribute(seeds,4));
  const material = new THREE.ShaderMaterial({
    depthWrite:false, transparent:true,
    uniforms:{
      drift:{value:new THREE.Vector3()}, relative:{value:new THREE.Vector3()},
      intensity:{value:0}, daylight:{value:1},
    },
    vertexShader:`
      attribute vec4 seed;
      uniform vec3 drift, relative;
      uniform float intensity;
      varying vec2 coord;
      varying float opacity;
      void main(){
        // Wrap a world-anchored field around each camera, including the mirror.
        vec3 box=vec3(51.,17.,51.);
        float size=seed.w;
        vec3 flow=drift*vec3(1.,.70+.55*size,1.);
        vec3 p=mod(seed.xyz*box+flow-cameraPosition+box*.5,box)-box*.5;
        float dist=length(p);
        float fade=smoothstep(1.9,4.2,length(p.xz))*(1.-smoothstep(16.,25.,dist))
          *(1.-smoothstep(6.5,8.5,abs(p.y)));
        vec3 eye=mat3(viewMatrix)*p;
        if (fade<=0. || eye.z>=-.25) {
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        vec3 velocity=mat3(viewMatrix)*(relative+vec3(0.,-8.*(.70+.55*size),0.));
        // Project the velocity at the drop, including motion along the view axis.
        vec2 tangent=velocity.xy+eye.xy*velocity.z/max(.4,-eye.z);
        vec2 axis=normalize(tangent+vec2(.0001));
        float halfLength=clamp(length(tangent)*(.002+.0045*size),.021,.43);
        float width=(.003+.005*size)+dist*.00068;
        eye.xy+=axis*position.y*halfLength+vec2(axis.y,-axis.x)*position.x*width;
        coord=position.xy;
        opacity=fade*(.12+.29*size)*(.55+.45*intensity);
        gl_Position=projectionMatrix*vec4(eye,1.);
      }`,
    fragmentShader:`
      varying vec2 coord;
      varying float opacity;
      uniform float daylight;
      void main(){
        float a=(1.-smoothstep(.0,1.,abs(coord.x)))*(1.-smoothstep(.18,1.,abs(coord.y)));
        gl_FragColor=vec4(vec3(.68,.78,.88)*mix(.19,1.,daylight),a*opacity);
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(geo, material);
}

// Bake an irregular, feathered density profile once. No per-fragment noise loop.
function mistTexture() {
  const n=96, data=new Uint8Array(n*n);
  for (let y=0;y<n;y++) for (let x=0;x<n;x++) {
    const u=x/n*2-1, v=y/n*2-1;
    const noise=.73+.12*Math.sin(11*u+Math.sin(17*v))+.09*Math.cos(21*v-7*u)+.06*Math.random();
    data[y*n+x]=255*noise*Math.max(0,1-u*u-v*v)**2;
  }
  const tex=new THREE.DataTexture(data,n,n,THREE.RedFormat);
  tex.magFilter=tex.minFilter=THREE.LinearFilter;
  tex.needsUpdate=true;
  return tex;
}

function makeSpray() {
  const geo=quad();
  for (const name of ['center','shape']) {
    geo.setAttribute(name,new THREE.InstancedBufferAttribute(new Float32Array(sprayCapacity*4),4)
      .setUsage(THREE.DynamicDrawUsage));
  }
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,
    uniforms:{mask:{value:mistTexture()},tint:{value:new THREE.Color()},density:{value:0}},
    vertexShader:`
      attribute vec4 center, shape;
      varying vec2 coord;
      varying float opacity;
      uniform float density;
      void main(){
        vec4 eye=viewMatrix*vec4(center.xyz,1.);
        float d=max(0.,-eye.z);
        if (d<.35 || center.w<=0.) {
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        float c=cos(shape.w), s=sin(shape.w);
        coord=mat2(c,s,-s,c)*position.xy*.5+.5;
        eye.xy+=position.xy*shape.xy;
        opacity=center.w*smoothstep(.35,1.6,d)*(1.-smoothstep(80.,130.,d))*exp(-density*d*density*d);
        gl_Position=projectionMatrix*eye;
      }`,
    fragmentShader:`
      uniform sampler2D mask;
      uniform vec3 tint;
      varying vec2 coord;
      varying float opacity;
      void main(){
        gl_FragColor=vec4(tint,opacity*texture2D(mask,coord).r);
        #include <colorspace_fragment>
      }`,
  });
  return new THREE.Mesh(geo,material);
}

type XYZ = {x:number;y:number;z:number};
type Source = {id:string|number; x:number;y:number;z:number;fx:number;fz:number;speed:number;water:number;dist:number};
const byDistance=(a:Source,b:Source)=>a.dist-b.dist;

export class WetParticles {
  readonly rain=makeRain();
  readonly spray=makeSpray();
  private sources:Source[]=[];
  private spare:Source[]=[];
  private residual=new Map<string|number,{fraction:number;frame:number}>();
  private frame=0;
  private pool=Array.from({length:sprayCapacity},()=>({
    x:0,y:0,z:0,floor:0,vx:0,vy:0,vz:0,age:0,life:0,wet:0,rotation:0,expansion:0,
  }));
  private count=0;

  constructor(scene:THREE.Scene) {
    this.rain.name='Procedural_Rain_Emitter';
    this.spray.name='Tire_Wet_Spray_Emitter';
    for (const mesh of [this.rain,this.spray]) {
      mesh.visible=false;
      mesh.frustumCulled=false;
      scene.add(mesh);
    }
    this.rain.renderOrder=2;
  }

  // Queue nearby traffic before update. Use the existing field poses and
  // water samples, so the effect requires no extra network messages.
  source(id:string|number, pos:XYZ, direction:XYZ, kmh:number, water:number, camera:XYZ) {
    if (!(water>.055 && kmh>=22)) return;
    const dist=(pos.x-camera.x)**2+(pos.y-camera.y)**2+(pos.z-camera.z)**2;
    if (!(dist<130**2)) return;
    const length=Math.hypot(direction.x,direction.z);
    if (!(length>.01)) return;
    const s=this.spare.pop() ?? {} as Source;
    s.id=id; s.x=pos.x; s.y=pos.y; s.z=pos.z;
    s.fx=direction.x/length; s.fz=direction.z/length;
    s.speed=kmh/3.6; s.water=water; s.dist=dist;
    this.sources.push(s);
  }

  private emit(s:Source, dt:number, quality:number) {
    const speed=THREE.MathUtils.smoothstep(s.speed,5,61);
    const amount=THREE.MathUtils.smoothstep(s.water,.055,.86);
    const rate=quality*(9+55*speed)*Math.sqrt(amount)*(1-.75*s.dist/130**2);
    let state=this.residual.get(s.id);
    if (!state) {
      state={fraction:0,frame:this.frame};
      this.residual.set(s.id,state);
    }
    state.frame=this.frame;
    state.fraction+=dt*rate;
    while(state.fraction>=1) {
      state.fraction--;
      // Interpolate each emission along the previous frame's travel.
      const lag=state.fraction/rate;
      const back=1.65+s.speed*lag;
      for (let side=-1;side<=1;side+=2) {
        if(this.count===sprayCapacity) return;
        const p=this.pool[this.count++];
        const lateral=side*(.75+Math.random()*.15);
        p.x=s.x-s.fx*back-s.fz*lateral;
        p.z=s.z-s.fz*back+s.fx*lateral;
        p.floor=s.y-.31;
        p.y=s.y-.18+Math.random()*.1;
        const fine=Math.random()<.58;
        const out=side*(.35+Math.random()*2.3)*(.6+speed);
        const forward=s.speed*(fine ? .24 : .55);
        p.vx=s.fx*forward-s.fz*out;
        p.vz=s.fz*forward+s.fx*out;
        p.vy=(.6+speed*2.5)*(.6+Math.random());
        p.age=lag;
        p.life=(fine ? .56 : .19)*(.7+Math.random()*.65)*(.55+.65*speed);
        p.wet=amount*(.25+.75*speed)*(fine ? .24 : .46)/Math.sqrt(quality);
        p.rotation=Math.random()*6.28;
        p.expansion=(fine?3.6:1.8)*(.6+.7*speed);
      }
    }
  }

  update(dt:number, camera:THREE.Vector3, velocity:THREE.Vector3, snap:WeatherSnapshot, preset:GraphicsQualityPreset) {
    dt=Math.min(.1,Math.max(0,dt));
    const quality=preset==='performance' ? .48 : preset==='high' ? .76 : 1;
    const day=THREE.MathUtils.smoothstep(snap.solar.sunElevationSin,-.18,.18);
    const wx=Math.cos(snap.windHeadingRad)*snap.windSpeedMs*.6;
    const wz=Math.sin(snap.windHeadingRad)*snap.windSpeedMs*.6;
    const rain=this.rain;
    rain.visible=snap.rainIntensity>.01;
    if (rain.visible) {
      const u=rain.material.uniforms;
      u.drift.value.x+=dt*wx;
      u.drift.value.y-=dt*8;
      u.drift.value.z+=dt*wz;
      u.relative.value.set(wx-velocity.x,-velocity.y,wz-velocity.z);
      u.intensity.value=snap.rainIntensity;
      u.daylight.value=day;
      rain.geometry.instanceCount=Math.ceil(rainCapacity*quality*snap.rainIntensity);
    }

    this.frame++;
    if (!this.count && !this.sources.length && !this.residual.size) return;
    this.sources.sort(byDistance);
    const limit=preset==='performance'?6:preset==='high'?10:14;
    for(let i=0;i<Math.min(limit,this.sources.length);i++) this.emit(this.sources[i],dt,quality);
    while(this.sources.length) this.spare.push(this.sources.pop()!);
    for(const [id,state] of this.residual) if(state.frame!==this.frame) this.residual.delete(id);

    const {geometry,material}=this.spray;
    const center=geometry.getAttribute('center') as THREE.InstancedBufferAttribute;
    const shape=geometry.getAttribute('shape') as THREE.InstancedBufferAttribute;
    const drag=Math.exp(-dt*5);
    const travel=(1-drag)/5;
    let i=0;
    while(i<this.count) {
      const p=this.pool[i];
      if(p.age>=p.life) {
        this.pool[i]=this.pool[--this.count];
        this.pool[this.count]=p;
        continue;
      }
      const t=p.age/p.life;
      const radius=.23+p.expansion*p.age;
      const distSq=(p.x-camera.x)**2+(p.z-camera.z)**2;
      const nearFade=THREE.MathUtils.smoothstep(distSq,1,10);
      center.setXYZW(i,p.x,p.y,p.z,p.wet*(1-t*t)*nearFade);
      shape.setXYZW(i,radius*1.24,Math.min(radius*.77,(p.y-p.floor)*1.17),0,p.rotation+p.age*1.3);
      p.x+=wx*dt+(p.vx-wx)*travel;
      p.y+=p.vy*travel;
      p.z+=wz*dt+(p.vz-wz)*travel;
      p.vx=wx+(p.vx-wx)*drag; p.vz=wz+(p.vz-wz)*drag;
      p.vy*=drag;
      p.age+=dt;
      i++;
    }
    geometry.instanceCount=this.count;
    this.spray.visible=this.count>0;
    if (!this.count) return;
    material.uniforms.tint.value.setRGB(.49,.55,.6).multiplyScalar(.15+.85*day);
    material.uniforms.density.value=snap.effectiveFogDensity;
    for(const attr of [center,shape]) {
      attr.clearUpdateRanges();
      attr.addUpdateRange(0,this.count*4);
      attr.needsUpdate=true;
    }
  }
}
