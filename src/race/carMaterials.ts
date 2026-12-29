import * as THREE from 'three';
import { GLOW_PARS_FRAGMENT, glowUniforms } from '../effects/glow';
import type { Team } from './Rivals';

/**
 * Materials for the whole grid. Every car is an instance, so one draw call
 * paints ten liveries: `aCar` picks the team's colours and state from arrays.
 */
export const MAX_CARS = 10;

const colors = () => Array.from({ length: MAX_CARS }, () => new THREE.Color());
export const carUniforms = {
  uMain: { value: colors() },
  uAccent: { value: colors() },
  uTrim: { value: colors() },
  uHelmet: { value: colors() },
  uStyle: { value: new Array<number>(MAX_CARS).fill(0) },
  /** Angle the wheels turn while the shutter is open, radians. */
  uSmear: { value: new Array<number>(MAX_CARS).fill(0) },
  uHeat: { value: new Array<number>(MAX_CARS).fill(0) },
  uTail: { value: new Array<number>(MAX_CARS).fill(0) },
};

/** Two street reflections and the blend between them. See StreetProbes. */
export const reflection = {
  uEnvNext: { value: null as THREE.Texture | null },
  uEnvMix: { value: 0 },
};

export function setLivery(i: number, team: Team, style: number): void {
  carUniforms.uMain.value[i].set(team.main);
  carUniforms.uAccent.value[i].set(team.accent);
  carUniforms.uTrim.value[i].set(team.trim);
  carUniforms.uHelmet.value[i].set(team.helmet);
  carUniforms.uStyle.value[i] = style;
}

interface Patch {
  vertexPars?: string;
  vertex?: string;
  fragmentPars?: string;
  /** Runs after the base colour texture. */
  color?: string;
  /** Runs after the roughness texture. */
  roughness?: string;
  emissive?: string;
  /** Runs once the surface is set up for lighting. */
  surface?: string;
}

const CAR_PARS = `attribute float aCar;\n#define CAR int(aCar + 0.5)\n`;

function patch<T extends THREE.MeshStandardMaterial>(m: T, name: string, p: Patch): T {
  m.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, carUniforms, reflection);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${CAR_PARS}${p.vertexPars ?? ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${p.vertex ?? ''}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${p.fragmentPars ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${p.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${p.roughness ?? ''}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${p.emissive ?? ''}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n${p.surface ?? ''}`)
      // Reflections fade from one stretch of street to the next.
      .replace(
        '#include <envmap_physical_pars_fragment>',
        `uniform sampler2D uEnvNext;
uniform float uEnvMix;
#ifdef ENVMAP_TYPE_CUBE_UV
vec4 streetUV(sampler2D here, vec3 dir, float rough) {
  return mix(textureCubeUV(here, dir, rough), textureCubeUV(uEnvNext, dir, rough), uEnvMix);
}
#endif
${THREE.ShaderChunk.envmap_physical_pars_fragment.replaceAll('textureCubeUV( envMap,', 'streetUV( envMap,')}`,
      );
  };
  m.customProgramCacheKey = () => `car-${name}`;
  return m;
}

const BODY = {
  vertexPars: `attribute vec3 aBody;
varying vec3 vBody;
varying vec3 vMain;
varying vec3 vAccent;
varying vec3 vTrim;
varying float vStyle;
uniform vec3 uMain[${MAX_CARS}];
uniform vec3 uAccent[${MAX_CARS}];
uniform vec3 uTrim[${MAX_CARS}];
uniform float uStyle[${MAX_CARS}];
`,
  vertex: 'vBody = aBody; vMain = uMain[CAR]; vAccent = uAccent[CAR]; vTrim = uTrim[CAR]; vStyle = uStyle[CAR];',
  fragmentPars: 'varying vec3 vBody;\nvarying vec3 vMain;\nvarying vec3 vAccent;\nvarying vec3 vTrim;\nvarying float vStyle;',
};

/** Copies the Blender textures of a glTF material into a physical material with a lacquer layer. */
function lacquer(source: THREE.MeshStandardMaterial, options: THREE.MeshPhysicalMaterialParameters): THREE.MeshPhysicalMaterial {
  const { map, normalMap, roughnessMap, metalnessMap } = source;
  for (const t of [map, normalMap, roughnessMap]) if (t) t.anisotropy = 8;
  return new THREE.MeshPhysicalMaterial({ map, normalMap, roughnessMap, metalnessMap, aoMap: roughnessMap, metalness: 1, roughness: 1, ...options });
}

/** Team paint under a full clear coat. The colour split is drawn in the shader, so its edges stay crisp. */
export const paintMaterial = (source: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial =>
  patch(lacquer(source, { clearcoat: 0.85, clearcoatRoughness: 0.035, specularIntensity: 0.2, envMapIntensity: 0.85 }), 'paint', {
    ...BODY,
    // A full rim reflection of the low sun would bleach the team colour from behind.
    surface: 'material.clearcoatF90 = 0.4;',
    color: /* glsl */ `
{
  vec3 p = vBody;
  // Signed distance to the dark area: it rises toward the tail like a flame.
  float sweep = p.y - (0.17 + 0.33 * smoothstep(-0.5, 1.9, p.z) + 0.05 * sin(p.z * 3.0 + vStyle * 2.0));
  float spine = 0.055 + 0.02 * vStyle - abs(p.x);
  float d = vStyle < 0.5 ? sweep : mix(sweep, max(-spine, p.y - 0.62 - 0.1 * p.z), step(1.5, vStyle));
  if (p.z < -2.15 && p.y < 0.345 && abs(p.x) > 0.15) d = 0.70 - abs(p.x) + 0.06 * vStyle; // front wing tips
  if (p.z > 2.12 && p.y > 0.4) d = 0.468 - abs(p.x);                                         // rear wing
  float w = fwidth(d) + 0.0015;
  vec3 paint = mix(vAccent, vMain, smoothstep(-w, w, d));
  paint = mix(paint, vTrim, smoothstep(0.013 + w, 0.013, abs(d - 0.013)));
  // The baked texture holds panel gaps, duct interiors and traced shade.
  diffuseColor.rgb *= paint;
}`,
  });

/** Lacquered 2x2 twill. The weave is drawn from the body position and fades before it can shimmer. */
export const carbonMaterial = (source: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial =>
  patch(lacquer(source, { clearcoat: 0.6, clearcoatRoughness: 0.12 }), 'carbon', {
    vertexPars: 'attribute vec3 aBody;\nvarying vec3 vBody;\nvarying vec3 vFacing;',
    vertex: 'vBody = aBody; vFacing = abs(normal);',
    fragmentPars: /* glsl */ `varying vec3 vBody;
varying vec3 vFacing;
float weave() {
  vec2 q = (vFacing.y > vFacing.x && vFacing.y > vFacing.z ? vBody.xz : vFacing.x > vFacing.z ? vBody.zy : vBody.xy) / 0.011;
  float fade = smoothstep(0.55, 0.15, max(fwidth(q.x), fwidth(q.y)));
  vec2 cell = floor(q);
  float over = step(1.5, mod(cell.x + cell.y, 4.0));
  vec2 f = fract(q) - 0.5;
  float thread = 1.0 - 2.2 * (over > 0.5 ? f.x * f.x : f.y * f.y);
  return mix(0.5, mix(0.15, 1.0, over) * thread, fade);
}`,
    color: 'float twill = weave();\ndiffuseColor.rgb *= 0.55 + 0.9 * twill;',
    roughness: 'roughnessFactor = clamp(roughnessFactor + 0.22 * (0.5 - twill), 0.05, 1.0);',
  });

export const tyreMaterial = (source: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial =>
  patch(lacquer(source, { clearcoat: 0 }), 'tyre', {});

export const helmetMaterial = (): THREE.MeshPhysicalMaterial =>
  patch(new THREE.MeshPhysicalMaterial({ roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03 }), 'helmet', {
    vertexPars: `varying vec3 vHelmet;\nuniform vec3 uHelmet[${MAX_CARS}];`,
    vertex: 'vHelmet = uHelmet[CAR];',
    fragmentPars: 'varying vec3 vHelmet;',
    color: 'diffuseColor.rgb = vHelmet;',
  });

export const visorMaterial = (): THREE.MeshPhysicalMaterial =>
  patch(new THREE.MeshPhysicalMaterial({ color: 0x14161c, roughness: 0.06, metalness: 0.85, clearcoat: 1, clearcoatRoughness: 0.02, side: THREE.DoubleSide }), 'visor', {});

/** One row of the sticker sheet for each car. */
export const decalMaterial = (sheet: THREE.Texture): THREE.MeshPhysicalMaterial =>
  patch(
    new THREE.MeshPhysicalMaterial({ map: sheet, transparent: true, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.035, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, depthWrite: false }),
    'decal',
    { vertex: `vMapUv.y = (vMapUv.y + aCar) / ${MAX_CARS.toFixed(1)};` },
  );

/**
 * Wheel motion blur. The cover carries Blender's picture of the wheel. As the
 * wheel speeds up the shader averages that picture along the arc each point
 * travels while the shutter is open, and hides the spokes that would strobe.
 */
export const faceMaterial = (source: THREE.MeshStandardMaterial): THREE.MeshPhysicalMaterial => {
  const m = new THREE.MeshPhysicalMaterial({ map: source.map, transparent: true, roughness: 0.42, metalness: 0.25, clearcoat: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const patched = patch(m, 'face', {
    vertexPars: `varying float vSmear;\nvarying float vHeat;\nuniform float uSmear[${MAX_CARS}];\nuniform float uHeat[${MAX_CARS}];`,
    vertex: 'vSmear = uSmear[CAR]; vHeat = uHeat[CAR];',
    fragmentPars: 'varying float vSmear;\nvarying float vHeat;\nfloat kefSpokes;',
    color: /* glsl */ `
{
  const int TAPS = 14;
  vec2 q = vMapUv - 0.5;
  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec4 sum = vec4(0.0);
  for (int i = 0; i < TAPS; i++) {
    float a = vSmear * ((float(i) + jitter) / float(TAPS) - 0.5);
    float c = cos(a), s = sin(a);
    vec4 t = texture2D(map, vec2(c * q.x - s * q.y, s * q.x + c * q.y) + 0.5);
    sum += vec4(t.rgb * t.a, t.a);
  }
  sum /= float(TAPS);
  kefSpokes = sum.a;
  diffuseColor = vec4(sum.rgb + 0.012 * (1.0 - sum.a), smoothstep(0.16, 0.5, vSmear));
}`,
    emissive: /* glsl */ `
{
  // Hot discs still show through the blurred spokes.
  float r = length(vMapUv - 0.5) * 0.72;
  totalEmissiveRadiance += vec3(1.0, 0.16, 0.02) * vHeat * 2.6 * (1.0 - kefSpokes) * smoothstep(0.10, 0.13, r) * smoothstep(0.205, 0.185, r);
}`,
  });
  const compile = patched.onBeforeCompile;
  patched.onBeforeCompile = (shader, renderer) => {
    compile.call(patched, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', '');
  };
  return patched;
};

/** Sky light the car blocks from the road, traced by Cycles. Drawn as a dark layer on the asphalt. */
export function shadeMaterial(source: THREE.MeshStandardMaterial): THREE.MeshBasicMaterial {
  const map = source.map!;
  map.colorSpace = THREE.NoColorSpace;
  map.needsUpdate = true;
  const m = new THREE.MeshBasicMaterial({ map, color: 0x000000, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <map_fragment>',
      'diffuseColor.a = 0.92 * smoothstep(0.03, 1.0, 1.0 - texture2D(map, vMapUv).r);',
    );
  };
  m.customProgramCacheKey = () => 'car-shade';
  return m;
}

/** Lamps that feed the bloom pass, with brightness read per car. */
export function lampMaterial(color: THREE.ColorRepresentation, level: 'uHeat' | 'uTail' | number, gain = 1): THREE.ShaderMaterial {
  const live = typeof level === 'string';
  return new THREE.ShaderMaterial({
    uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...glowUniforms, ...(live && { [level]: carUniforms[level] }), uColor: { value: new THREE.Color(color) } },
    vertexShader: /* glsl */ `
${CAR_PARS}
${live ? `uniform float ${level}[${MAX_CARS}];` : ''}
varying float vLevel;
#include <fog_pars_vertex>
void main() {
  vLevel = ${gain.toFixed(3)} * ${live ? `${level}[CAR]` : level.toFixed(3)};
  vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  #include <fog_vertex>
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
varying float vLevel;
${GLOW_PARS_FRAGMENT}
#include <fog_pars_fragment>
void main() {
  glowDepthTest();
  gl_FragColor = vec4(uColor * vLevel, 1.0);
  #include <fog_fragment>
}`,
    fog: true,
  });
}

/** Numbers, names and small print. Columns match the decal UVs in blender/car.py. */
export function stickerSheet(teams: readonly Team[]): THREE.CanvasTexture {
  const W = 1024;
  const H = 192;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H * MAX_CARS;
  const g = c.getContext('2d')!;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  teams.slice(0, MAX_CARS).forEach((team, row) => {
    const ink = `#${new THREE.Color(team.trim).getHexString()}`;
    /** Fits text into a cell whose printed shape is `aspect` wide. */
    const write = (text: string, x: number, width: number, aspect: number, size: number, fill: string, outline = 0) => {
      g.save();
      g.beginPath();
      g.rect(x, row * H, width, H);
      g.clip();
      g.translate(x + width / 2, (row + 0.53) * H);
      g.scale(width / (aspect * 100), H / 100);
      g.font = `italic 800 ${size}px 'Saira Condensed', 'Arial Narrow', sans-serif`;
      const most = aspect * 100 - 14;
      if (outline) {
        g.lineWidth = outline;
        g.strokeStyle = 'rgba(10,10,12,.95)';
        g.strokeText(text, 0, 0, most);
      }
      g.fillStyle = fill;
      g.fillText(text, 0, 0, most);
      g.restore();
    };
    write(String(team.number), 0, W * 0.25, 1.333, 100, '#fff', 13);
    write(team.name === 'Papaya' ? 'LE KEF' : team.name.toUpperCase(), W * 0.25, W * 0.5, 5.32, 98, team.name === 'Papaya' ? '#fff' : ink);
    write(team.name === 'Papaya' ? 'PAPAYA' : 'KASBAH', W * 0.75, W * 0.25, 2.66, 62, ink);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false;
  t.anisotropy = 8;
  return t;
}
