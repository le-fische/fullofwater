import * as THREE from 'three';

/**
 * Shared atmospheric fog uniforms updated once per frame by EnvironmentManager.
 * Gives Eifel valleys (e.g. Breidscheid at 323m) cooler denser mist while 624m ridges
 * stay crisp and sunset backlighting adds warm Mie in-scattering toward the sun.
 */
export const EIFEL_FOG_UNIFORMS = {
  uSunDir: { value: new THREE.Vector3(0.4, 0.5, 0.7).normalize() },
  uSunScatterColor: { value: new THREE.Color(0xffb56b) },
  uValleyFogColor: { value: new THREE.Color(0x6b8299) },
  uValleyFloorY: { value: 330.0 },
  uValleyHeightFalloff: { value: 0.0065 },
  uSunScatterStrength: { value: 0.35 },
  uRidgeFogY: { value: 600.0 },
  uRidgeMistStrength: { value: 0.0 },
  uSnowCover: { value: 0.0 },
  uTrackAmbientWetness: { value: 0.0 },
  uTrackGrooveWetness: { value: 0.0 },
  uWeatherTime: { value: 0.0 },
  uRainIntensityGlobal: { value: 0.0 },
};

export function updateGlobalWeatherUniforms(
  ambientWetness: number,
  grooveWetness: number,
  snowCover: number,
  rainIntensity: number,
  timeSec: number,
  ridgeFogY?: number,
  ridgeMistStrength?: number
): void {
  EIFEL_FOG_UNIFORMS.uTrackAmbientWetness.value = Math.max(0, Math.min(1, ambientWetness));
  EIFEL_FOG_UNIFORMS.uTrackGrooveWetness.value = Math.max(0, Math.min(1, grooveWetness));
  EIFEL_FOG_UNIFORMS.uSnowCover.value = Math.max(0, Math.min(1, snowCover));
  EIFEL_FOG_UNIFORMS.uRainIntensityGlobal.value = Math.max(0, Math.min(1, rainIntensity));
  EIFEL_FOG_UNIFORMS.uWeatherTime.value = timeSec;
  if (typeof ridgeFogY === 'number' && Number.isFinite(ridgeFogY)) {
    EIFEL_FOG_UNIFORMS.uRidgeFogY.value = ridgeFogY;
  }
  if (typeof ridgeMistStrength === 'number' && Number.isFinite(ridgeMistStrength)) {
    EIFEL_FOG_UNIFORMS.uRidgeMistStrength.value = Math.max(0, Math.min(1, ridgeMistStrength));
  }
}

const COOL_MIST_BASE = new THREE.Color(0x6b8299);
const NIGHT_MIST_BASE = new THREE.Color(0x0b1528);

/**
 * Synchronizes shared altitude-weighted & sun-scattered fog uniforms with current sky lighting.
 * Zero per-frame allocations.
 */
export function updateEifelFogUniforms(
  sunDir: THREE.Vector3,
  sunColor: THREE.Color,
  fogColor: THREE.Color,
  sunElev: number,
  rainIntensity: number
): void {
  EIFEL_FOG_UNIFORMS.uSunDir.value.copy(sunDir).normalize();

  // Warm sunset / dawn scatter peak when sun sits near the horizon
  const sunsetFactor = Math.max(0.0, 1.0 - Math.abs(sunElev - 0.05) / 0.35);
  const daylightGate = Math.max(0.0, Math.min(1.0, (sunElev + 0.18) / 0.28));
  const dryBoost = 1.0 - Math.min(0.7, rainIntensity * 0.65);

  EIFEL_FOG_UNIFORMS.uSunScatterColor.value.copy(sunColor);
  EIFEL_FOG_UNIFORMS.uSunScatterStrength.value =
    (0.14 + 0.42 * sunsetFactor) * daylightGate * dryBoost;

  // Cooler valley mist below 400m derived from active horizon fog + cool twilight tint
  const mistRef = sunElev < -0.1 ? NIGHT_MIST_BASE : COOL_MIST_BASE;
  EIFEL_FOG_UNIFORMS.uValleyFogColor.value.copy(fogColor).lerp(mistRef, 0.32);
}

/**
 * Injects altitude-weighted + sun-scattered fog into any MeshStandardMaterial while
 * preserving any existing onBeforeCompile customization hook.
 */
export function applyEifelAtmosphericFog(
  material: THREE.MeshStandardMaterial,
  existingOnBeforeCompile?: (shader: THREE.WebGLProgramParametersWithUniforms) => void,
  cacheKeySuffix = 'eifel_atmo_fog_v1'
): THREE.MeshStandardMaterial {
  const prevCacheKey = material.customProgramCacheKey
    ? material.customProgramCacheKey.bind(material)
    : () => '';

  material.customProgramCacheKey = () => {
    const base = prevCacheKey();
    return base ? `${base}_${cacheKeySuffix}` : cacheKeySuffix;
  };

  material.onBeforeCompile = (shader, renderer) => {
    if (existingOnBeforeCompile) {
      existingOnBeforeCompile(shader);
    }

    Object.assign(shader.uniforms, EIFEL_FOG_UNIFORMS);

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vEifelWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 eifelWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  eifelWp = instanceMatrix * eifelWp;
#endif
eifelWp = modelMatrix * eifelWp;
vEifelWorldPos = eifelWp.xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uSunDir;
uniform vec3 uSunScatterColor;
uniform vec3 uValleyFogColor;
uniform float uValleyFloorY;
uniform float uValleyHeightFalloff;
uniform float uSunScatterStrength;
uniform float uRidgeFogY;
uniform float uRidgeMistStrength;
uniform float uSnowCover;
varying vec3 vEifelWorldPos;`
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float eifelAltBoost = 1.0 + 0.55 * exp( -max( vEifelWorldPos.y - uValleyFloorY, 0.0 ) * uValleyHeightFalloff );
    float eifelRidgeFactor = smoothstep( uRidgeFogY - 110.0, uRidgeFogY + 15.0, vEifelWorldPos.y ) * uRidgeMistStrength;
    float eifelEffDensity = fogDensity * ( eifelAltBoost + eifelRidgeFactor * 0.85 );
    float fogFactor = 1.0 - exp( - eifelEffDensity * eifelEffDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  if ( uSnowCover > 0.01 ) {
    float snowPatch = 0.72 + 0.28 * sin( vEifelWorldPos.x * 0.045 ) * cos( vEifelWorldPos.z * 0.045 );
    float frostAmt = clamp( uSnowCover * 0.62 * snowPatch, 0.0, 0.68 );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, vec3( 0.82, 0.87, 0.94 ), frostAmt );
  }
  vec3 eifelViewDir = normalize( vEifelWorldPos - cameraPosition );
  float valleyTintMix = 0.38 * exp( -max( vEifelWorldPos.y - uValleyFloorY, 0.0 ) * uValleyHeightFalloff );
  float sunScatter = pow( max( dot( eifelViewDir, uSunDir ), 0.0 ), 5.0 ) * uSunScatterStrength;
  vec3 eifelFogCol = mix( fogColor, uValleyFogColor, valleyTintMix );
  eifelFogCol += uSunScatterColor * sunScatter;
  // Distant trees and terrain must converge to the same colour as cars and sky.
  eifelFogCol = mix(eifelFogCol, fogColor, smoothstep(0.65, 1.0, fogFactor));
  gl_FragColor.rgb = mix( gl_FragColor.rgb, eifelFogCol, clamp( fogFactor, 0.0, 1.0 ) );
#endif`
      );

    void renderer;
  };

  material.needsUpdate = true;
  return material;
}
