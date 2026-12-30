import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WetParticles } from '../src/host/render/wet-particles';
import { DynamicWeatherController } from '../src/common/weather-system';
import type { GraphicsQualityPreset } from '../src/host/render/graphics-settings';

const weather=new DynamicWeatherController();
weather.setWeather('heavy_rain',true);
const rain=weather.step(0,330,.9);
const camera=new THREE.Vector3(0,1,0);
const velocity=new THREE.Vector3(0,0,60);
const car=new THREE.Vector3(0,.35,17);

function simulate(hz:number, water:number, speed:number, preset:GraphicsQualityPreset, cars=1) {
  const wet=new WetParticles(new THREE.Scene());
  for(let i=0;i<hz/10;i++) {
    const position=car.clone();
    position.z-=(hz/10-1-i)*speed/(3.6*hz);
    for(let j=0;j<cars;j++) {
      wet.source(j%2 ? 'peer'+j : j,position,velocity,speed,water,camera);
    }
    wet.update(1/hz,camera,velocity,rain,preset);
  }
  return wet;
}

const full=simulate(60,1,216,'ultra');
const count=full.spray.geometry.instanceCount;
assert(count>0 && full.spray.visible && full.rain.visible);
for(const hz of [30,120]) assert.equal(simulate(hz,1,216,'ultra').spray.geometry.instanceCount,count);
const center=full.spray.geometry.getAttribute('center');
assert(center.getX(0)*center.getX(1)<0,'separate left and right tyre origins');
assert(center.getZ(0)<car.z,'wake trails the vehicle');
assert(simulate(60,.25,216,'ultra').spray.geometry.instanceCount<count,'drying line reduces spray');
assert(simulate(60,1,55,'ultra').spray.geometry.instanceCount<count,'less spray at lower speed');
assert(!simulate(60,0,216,'ultra').spray.visible);
assert(!simulate(60,1,0,'ultra').spray.visible);
const grid=simulate(60,1,216,'ultra',61);
const reduced=simulate(60,1,216,'performance',61);
assert(grid.spray.geometry.instanceCount===count*14);
assert(reduced.rain.geometry.instanceCount<grid.rain.geometry.instanceCount);
assert(reduced.spray.geometry.instanceCount<grid.spray.geometry.instanceCount);
weather.setWeather('clear',true);
const clear=weather.step(0,330,0);
full.update(.016,camera,velocity,clear,'ultra');
assert(!full.rain.visible && full.spray.visible,'airborne mist persists when rain stops');
for(let i=0;i<80;i++) full.update(1/60,camera,velocity,clear,'ultra');
assert(!full.spray.visible && full.spray.geometry.instanceCount===0);
console.log('PASS wet-weather emission, frame rate, 61-car budgets and dissipation');
