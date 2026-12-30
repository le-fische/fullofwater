import { MathUtils } from 'three';

// One exposure for the race scene, including its rear camera. Keep lamp
// visibility independent of how much light reaches the pavement.
export class RoadLighting {
  beam = 0;
  flashBeam = 0;
  range = 32;
  angle = .33;
  lens = 1;
  halo = 1;
  mist = 0;
  scatter = 0;
  circuitLights = false;

  update(sun: number, density: number, rain: number, snow: number, cloud: number) {
    const dark = 1 - MathUtils.smoothstep(sun, -.14, .22);
    const mist = this.mist = MathUtils.smoothstep(density, .0028, .0105);
    // The same shaft needs less radiance against dark nighttime scenery.
    this.scatter = mist * MathUtils.lerp(.68, .44, dark);
    const weather = Math.min(1, Math.max(rain, snow, mist, cloud * .25));
    // A flash is primarily a visible signal in daylight. In dense fog
    // extra high-beam throw would just light the mist in front of the car.
    this.beam = MathUtils.lerp(.06 + .65 * weather, 27, dark) * (1 - .32 * mist);
    this.flashBeam = this.beam * (1.72 - .12 * mist);
    this.range = MathUtils.lerp(32 + 22 * weather, 232, dark) * (1 - .68 * mist);
    this.angle = MathUtils.lerp(.33, .61, dark);
    this.lens = MathUtils.lerp(.46, .9, dark);
    this.halo = MathUtils.lerp(.13, .78, dark) * (1 - .2 * mist);
    this.circuitLights = sun < .055;
  }
}

export const roadLighting = new RoadLighting();
