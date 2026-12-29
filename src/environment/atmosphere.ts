import * as THREE from 'three';
import { SUN_DIRECTION } from './sun';

const glsl = (n: number) => n.toFixed(6);

/** Integer-hash value noise. Stays stable at large world coordinates. */
export const NOISE_GLSL = /* glsl */ `
float kefHash(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p))) * uvec2(1597334673u, 3812015801u);
  uint n = (q.x ^ q.y) * 1597334673u;
  n = (n ^ (n >> 15u)) * 2246822519u;
  return float(n ^ (n >> 13u)) * (1.0 / 4294967295.0);
}
float kefNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(kefHash(i), kefHash(i + vec2(1.0, 0.0)), f.x),
             mix(kefHash(i + vec2(0.0, 1.0)), kefHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float kefFbm(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    s += a * kefNoise(p);
    p = p * 2.03 + vec2(11.3, 7.7);
    a *= 0.5;
  }
  return s;
}
`;

/** Sky radiance along a direction. The sky dome and the fog both use it, so distant ridges melt into the horizon. */
export const ATMOSPHERE_GLSL = /* glsl */ `
const vec3 KEF_SUN = vec3(${glsl(SUN_DIRECTION.x)}, ${glsl(SUN_DIRECTION.y)}, ${glsl(SUN_DIRECTION.z)});
vec3 kefAtmosphere(vec3 dir) {
  float mu = max(dot(dir, KEF_SUN), 0.0);
  float h = max(dir.y, 0.0);
  float side = 0.5 + 0.5 * dot(normalize(dir.xz + vec2(1e-5)), normalize(KEF_SUN.xz));
  side *= side;
  vec3 horizon = mix(vec3(0.50, 0.38, 0.42), vec3(1.05, 0.52, 0.22), side);
  vec3 middle = mix(vec3(0.33, 0.36, 0.50), vec3(0.72, 0.50, 0.38), side);
  vec3 zenith = vec3(0.09, 0.17, 0.36);
  vec3 col = mix(horizon, middle, smoothstep(0.0, 0.22, h));
  col = mix(col, zenith, smoothstep(0.12, 0.75, h));
  col += vec3(1.0, 0.50, 0.18) * pow(mu, 7.0) * 0.28;
  col += vec3(1.0, 0.66, 0.32) * pow(mu, 90.0) * 0.75;
  return col;
}
`;

export const FOG_DENSITY = 0.000235;

/**
 * Swaps Three's flat fog for direction-aware haze: warm toward the sun, mauve
 * away from it, thinner with altitude. Every built-in material with fog picks it up.
 * Call once, before any material compiles.
 */
export function installAtmosphericFog(): void {
  THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying vec3 vFogRay;
#endif`;
  THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogRay = mvPosition.xyz * mat3(viewMatrix);
#endif`;
  THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform float fogDensity;
  varying vec3 vFogRay;
  ${ATMOSPHERE_GLSL}
  float kefFogAmount(vec3 ray) {
    float dist = length(ray);
    float midHeight = max(cameraPosition.y + ray.y * 0.5, 0.0);
    float density = fogDensity * mix(0.55, 1.15, exp(-midHeight / 260.0));
    return 1.0 - exp(-pow(dist * density, 1.45));
  }
  vec3 kefFogColor(vec3 ray) {
    vec3 dir = normalize(ray);
    dir.y = max(dir.y, 0.015);
    return kefAtmosphere(normalize(dir)) * fogColor;
  }
#endif`;
  THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  gl_FragColor.rgb = mix(gl_FragColor.rgb, kefFogColor(vFogRay), kefFogAmount(vFogRay));
#endif`;
}
