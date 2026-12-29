import * as THREE from 'three';
import { NOISE_GLSL } from '../environment/atmosphere';
import { AVENUE } from './heightfield';

const SHADOWED_SUN = 'getDirectionalLightInfo( directionalLight, directLight );';

const v2 = (x: number, y: number) => `vec2(${x.toFixed(2)}, ${y.toFixed(2)})`;

const TERRAIN_COLOR = /* glsl */ `
  vec3 wp = vWorldPos;
  vec3 wn = normalize(vWorldNormal);
  float viewDist = length(vViewPosition);
  float grove = vLand.x;
  float farmed = vLand.y;
  float town = vLand.z;

  float broad = kefFbm(wp.xz / 95.0);
  // Rotated octaves keep the noise lattice from showing as a weave.
  vec2 turned = mat2(0.80, 0.60, -0.60, 0.80) * wp.xz;
  float fine = 0.6 * kefNoise(turned / 3.4) + 0.4 * kefNoise(mat2(0.28, 0.96, -0.96, 0.28) * wp.xz / 1.3);
  float flatness = wn.y;

  // Dry garrigue on open hills.
  vec3 scrub = mix(vec3(0.235, 0.200, 0.095), vec3(0.420, 0.330, 0.165), smoothstep(0.25, 0.7, broad));
  float bushes = smoothstep(0.56, 0.74, kefNoise(wp.xz / 7.5) * 0.7 + kefNoise(wp.xz / 19.0) * 0.45);
  scrub = mix(scrub, vec3(0.095, 0.110, 0.045), bushes * 0.75);

  // Patchwork of wheat, fallow and ploughed plots.
  vec2 warp = vec2(kefNoise(wp.xz / 210.0), kefNoise(wp.xz / 210.0 + 50.0)) * 60.0;
  vec2 plotUv = mat2(0.93, 0.36, -0.36, 0.93) * (wp.xz + warp) / vec2(118.0, 74.0);
  vec2 plot = floor(plotUv);
  vec2 inPlot = fract(plotUv);
  float crop = kefHash(plot);
  vec3 field = crop < 0.42 ? vec3(0.560, 0.390, 0.135)
             : crop < 0.62 ? vec3(0.200, 0.225, 0.075)
             : crop < 0.82 ? vec3(0.300, 0.160, 0.082)
                           : vec3(0.450, 0.325, 0.180);
  float rowsFade = 1.0 - smoothstep(250.0, 700.0, viewDist);
  float along = kefHash(plot + 19.0) < 0.5 ? inPlot.x * 118.0 : inPlot.y * 74.0;
  field *= 1.0 - 0.09 * rowsFade * smoothstep(-0.2, 0.6, sin(along * 1.9));
  vec2 edge = min(inPlot, 1.0 - inPlot) * vec2(118.0, 74.0);
  field = mix(vec3(0.150, 0.150, 0.062), field, smoothstep(1.2, 4.0, min(edge.x, edge.y)));
  vec3 soil = mix(scrub, field, farmed * smoothstep(0.90, 0.965, flatness));

  // Red-brown tilled earth between olive rows.
  soil = mix(soil, vec3(0.330, 0.190, 0.100), grove * 0.8);
  // Pale streets and yards.
  soil = mix(soil, vec3(0.500, 0.405, 0.295) * (0.8 + 0.4 * fine), town * 0.8);

  // Main avenue: asphalt, paved sidewalks and a checkered median.
  vec2 av = ${v2(AVENUE.bx - AVENUE.ax, AVENUE.bz - AVENUE.az)};
  vec2 fromA = wp.xz - ${v2(AVENUE.ax, AVENUE.az)};
  float avLength = length(av);
  vec2 avDir = av / avLength;
  float avAlong = dot(fromA, avDir);
  float avSide = abs(dot(fromA, vec2(-avDir.y, avDir.x)));
  float road = step(0.0, avAlong) * step(avAlong, avLength) * step(avSide, ${AVENUE.halfWidth.toFixed(1)});
  if (road > 0.5) {
    float checker = mod(floor(avAlong / 1.2) + floor(avSide / 1.2), 2.0);
    vec3 paving = mix(vec3(0.52, 0.45, 0.36), vec3(0.26, 0.24, 0.21), checker);
    vec3 asphalt = vec3(0.115, 0.108, 0.105) * (0.85 + 0.3 * fine);
    asphalt = mix(asphalt, vec3(0.6), step(abs(avSide - 5.2), 0.12) * step(0.5, fract(avAlong / 7.0)));
    soil = avSide < 1.5 ? paving : avSide > 8.9 ? vec3(0.42, 0.36, 0.29) : asphalt;
  }

  // Limestone shows wherever the ground is steep, in horizontal beds.
  float bed = wp.y / 7.5 + 1.6 * kefNoise(wp.xz / 60.0);
  float strata = kefHash(vec2(floor(bed), 3.0));
  float seam = smoothstep(0.0, 0.14, fract(bed)) * smoothstep(1.0, 0.86, fract(bed));
  vec3 rock = mix(vec3(0.430, 0.335, 0.235), vec3(0.690, 0.565, 0.420), strata);
  rock *= mix(1.0, seam, 0.10 + 0.26 * broad);
  rock *= 0.80 + 0.40 * kefNoise(vec2((wp.x + wp.z) / 5.0, wp.y / 16.0));
  float rockiness = smoothstep(0.90, 0.72, flatness + 0.09 * (broad - 0.5) + 0.05 * (fine - 0.5));
  vec3 ground = mix(soil * (0.84 + 0.32 * fine), rock, rockiness);

  diffuseColor.rgb = ground;
`;

const TERRAIN_NORMAL = /* glsl */ `
  // Fine relief from noise gradients, faded out before it can alias.
  float bump = (1.0 - smoothstep(120.0, 900.0, viewDist)) * mix(0.16, 0.60, rockiness);
  if (bump > 0.001) {
    vec2 q = (rockiness > 0.5 ? vec2(wp.x + wp.z, wp.y * 1.6) : turned) / 4.5;
    float n0 = kefFbm(q);
    vec2 grad = vec2(kefFbm(q + vec2(0.2, 0.0)) - n0, kefFbm(q + vec2(0.0, 0.2)) - n0);
    vec3 offset = rockiness > 0.5 ? vec3(grad.x, grad.y, grad.x) : vec3(grad.x, 0.0, grad.y);
    normal = normalize(normal - bump * 1.7 * (viewMatrix * vec4(offset, 0.0)).xyz);
  }
`;

/**
 * Standard PBR material with the land cover painted procedurally in world
 * space. Colour does not depend on mesh detail, so LOD switches stay quiet.
 */
export function createTerrainMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, envMapIntensity: 0.55 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
attribute vec4 land;
varying vec4 vLand;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;`,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
vLand = land;
vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
vWorldNormal = normal;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec4 vLand;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;
${NOISE_GLSL}`,
      )
      .replace('#include <color_fragment>', TERRAIN_COLOR)
      .replace('#include <normal_fragment_maps>', TERRAIN_NORMAL)
      .replace(
        '#include <lights_fragment_begin>',
        // Baked mountain shadow applies to the sun only, never to explosion light.
        THREE.ShaderChunk.lights_fragment_begin.replace(SHADOWED_SUN, `${SHADOWED_SUN}\ndirectLight.color *= vLand.w;`),
      );
  };
  return material;
}
