export const FULLSCREEN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** 13-tap downsample. Stable enough that small bright pixels do not flicker. */
export const BLOOM_DOWN = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 uTexel;
vec3 s(float x, float y) { return min(texture2D(tInput, vUv + uTexel * vec2(x, y)).rgb, vec3(40.0)); }
void main() {
  vec3 c = s(0.0, 0.0) * 0.125;
  c += (s(-2.0, 2.0) + s(2.0, 2.0) + s(-2.0, -2.0) + s(2.0, -2.0)) * 0.03125;
  c += (s(0.0, 2.0) + s(-2.0, 0.0) + s(2.0, 0.0) + s(0.0, -2.0)) * 0.0625;
  c += (s(-1.0, 1.0) + s(1.0, 1.0) + s(-1.0, -1.0) + s(1.0, -1.0)) * 0.125;
  gl_FragColor = vec4(c, 1.0);
}`;

/** Tent-filter upsample, added onto the next larger mip. */
export const BLOOM_UP = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uWeight;
vec3 s(float x, float y) { return texture2D(tInput, vUv + uTexel * vec2(x, y)).rgb; }
void main() {
  vec3 c = s(0.0, 0.0) * 4.0;
  c += (s(0.0, 1.0) + s(-1.0, 0.0) + s(1.0, 0.0) + s(0.0, -1.0)) * 2.0;
  c += s(-1.0, 1.0) + s(1.0, 1.0) + s(-1.0, -1.0) + s(1.0, -1.0);
  gl_FragColor = vec4(c / 16.0 * uWeight, 1.0);
}`;

/** Radial blur away from the flight vector. The mask keeps the centre of the frame sharp. */
export const RADIAL_BLUR = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 uCenter;
uniform float uAspect;
uniform float uStrength;
const int TAPS = 14;
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
void main() {
  vec2 fromCenter = vUv - uCenter;
  vec2 fromMiddle = (vUv - 0.5) * vec2(min(uAspect, 1.6), 1.0);
  float mask = smoothstep(0.30, 0.82, length(fromMiddle));
  vec2 reach = fromCenter * mask * uStrength;
  float jitter = ign(gl_FragCoord.xy);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < TAPS; i++) {
    float t = (float(i) + jitter) / float(TAPS);
    sum += min(texture2D(tInput, vUv - reach * t).rgb, vec3(30.0));
  }
  gl_FragColor = vec4(sum / float(TAPS), 1.0);
}`;

/** Bloom composite, vignette, ACES tone map, warm split-tone, sRGB encode, dither. */
export const GRADE = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tInput;
uniform sampler2D tBloom;
uniform float uBloom;
uniform float uExposure;
uniform float uGrade;
uniform float uAspect;

vec3 aces(vec3 v) {
  v = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * v;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  v = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * (a / b);
  return clamp(v, 0.0, 1.0);
}
vec3 toSrgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec3 hdr = texture2D(tInput, vUv).rgb + texture2D(tBloom, vUv).rgb * uBloom;
  // Vignette in linear light, so the sun stays white near the frame edge.
  vec2 d = (vUv - 0.5) * vec2(min(uAspect, 1.8) / 1.5, 1.0);
  hdr *= 1.0 - 0.55 * uGrade * smoothstep(0.35, 0.95, length(d));
  vec3 c = toSrgb(aces(hdr * uExposure));

  // Warm contrast: gentle S-curve, amber highlights, cool shadows.
  vec3 g = mix(c, c * c * (3.0 - 2.0 * c), 0.28);
  float luma = dot(g, vec3(0.2126, 0.7152, 0.0722));
  g += mix(vec3(-0.010, 0.002, 0.018), vec3(0.030, 0.006, -0.026), smoothstep(0.12, 0.72, luma));
  g = mix(vec3(luma), g, 1.09);

  c = mix(c, g, uGrade) + (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;
