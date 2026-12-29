import * as THREE from 'three';
import { NOISE_GLSL } from '../environment/atmosphere';
import { GLOW_PARS_FRAGMENT, glowUniforms, markGlowing } from './glow';

export type ParticleLook = 'smoke' | 'fire' | 'spark';

export interface Particle {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  life: number;
  /** Radius in metres at birth and death. */
  size: [number, number];
  /** Linear RGB (values above 1 glow) and starting opacity. */
  from: [number, number, number, number];
  to: [number, number, number];
  drag?: number;
  gravity?: number;
}

const VERTEX = /* glsl */ `
attribute vec4 aOrigin;   // xyz, birth time
attribute vec4 aVelocity; // xyz, lifetime
attribute vec4 aShape;    // start radius, end radius, drag, seed
attribute vec4 aFrom;     // rgb, opacity
attribute vec4 aTo;       // rgb, gravity
uniform float uTime;
varying vec2 vCorner;
varying vec4 vTint;
varying float vAge;
varying float vSeed;
#include <fog_pars_vertex>

void main() {
  float age = uTime - aOrigin.w;
  float t = age / aVelocity.w;
  if (t < 0.0 || t >= 1.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  float drag = aShape.z;
  float decay = exp(-drag * age);
  vec3 travel = drag > 0.001 ? aVelocity.xyz * (1.0 - decay) / drag : aVelocity.xyz * age;
  vec4 world = modelMatrix * vec4(aOrigin.xyz + travel, 1.0);
  world.y += 0.5 * aTo.w * age * age;
  vec4 mvPosition = viewMatrix * world;

  float size = mix(aShape.x, aShape.y, 1.0 - (1.0 - t) * (1.0 - t));
  vec2 corner = position.xy;
  #ifdef SPARK
    vec3 v = aVelocity.xyz * decay + vec3(0.0, aTo.w * age, 0.0);
    vec3 streak = (viewMatrix * vec4(v, 0.0)).xyz;
    vec2 along = normalize(streak.xy + vec2(1e-4));
    mvPosition.xyz += streak * corner.y * 0.035;
    mvPosition.xy += (vec2(along.y, -along.x) * corner.x + along * corner.y) * size;
  #else
    float spin = aShape.w * 6.2831 + (aShape.w - 0.5) * age * 1.2;
    float s = sin(spin);
    float c = cos(spin);
    mvPosition.xy += mat2(c, -s, s, c) * corner * size;
  #endif

  vCorner = corner;
  vAge = t;
  vSeed = aShape.w;
  vTint = vec4(mix(aFrom.rgb, aTo.rgb, t), aFrom.a);
  #ifdef SMOKE
    // Puffs dissolve near the lens so the chase camera can fly through a trail.
    vTint.a *= smoothstep(2.0, 9.0 + size, -mvPosition.z);
  #endif
  #include <fog_vertex>
  gl_Position = projectionMatrix * mvPosition;
}`;

const FRAGMENT = /* glsl */ `
varying vec2 vCorner;
varying vec4 vTint;
varying float vAge;
varying float vSeed;
${NOISE_GLSL}
${GLOW_PARS_FRAGMENT}
#include <fog_pars_fragment>

void main() {
  float r = length(vCorner);
  if (r > 1.0) discard;
  #ifndef SMOKE
    glowDepthTest();
  #endif
  #ifdef SPARK
    float body = pow(1.0 - r, 1.6) * (1.0 - vAge * vAge);
    vec3 col = mix(vTint.rgb, vec3(4.0, 3.2, 2.0), smoothstep(0.5, 0.0, r) * (1.0 - vAge));
    float alpha = body * vTint.a;
  #else
    float puff = kefFbm(vCorner * 1.9 + vSeed * 61.0 + vAge * 0.7);
    float edge = (1.0 - smoothstep(0.25, 1.0, r + (puff - 0.45) * 0.9)) * (1.0 - smoothstep(0.7, 1.0, r));
    #ifdef SMOKE
      float fade = smoothstep(0.0, 0.06, vAge) * pow(1.0 - vAge, 1.5);
      vec3 col = vTint.rgb * (0.72 + 0.55 * puff);
      float alpha = edge * fade * vTint.a;
    #else
      float fade = pow(1.0 - vAge, 1.3);
      // Hot filaments over a dim body keep overlapping flames from clipping flat.
      float heat = smoothstep(0.30, 0.72, puff);
      vec3 col = vTint.rgb * (0.25 + 1.6 * heat * heat);
      float alpha = edge * fade * vTint.a;
    #endif
  #endif
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col, alpha);
  #ifdef USE_FOG
    float haze = kefFogAmount(vFogRay);
    #ifdef SMOKE
      gl_FragColor.rgb = mix(gl_FragColor.rgb, kefFogColor(vFogRay), haze);
    #else
      gl_FragColor.a *= 1.0 - haze;
    #endif
  #endif
}`;

const LAYOUT = ['aOrigin', 'aVelocity', 'aShape', 'aFrom', 'aTo'] as const;

/**
 * Fixed-size ring of GPU particles. The CPU writes each particle once at birth
 * and the vertex shader works out its whole life from the clock, so running
 * particles cost no uploads and nothing is allocated during play.
 */
export class ParticlePool {
  readonly mesh: THREE.Mesh;
  private readonly attributes: THREE.InstancedBufferAttribute[];
  private readonly time = { value: 0 };
  private cursor = 0;
  private written = 0;
  /** Birth-to-death horizon, used to skip drawing when nothing is alive. */
  private lastDeath = 0;

  constructor(
    look: ParticleLook,
    private readonly capacity: number,
  ) {
    const quad = new THREE.PlaneGeometry(2, 2);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(quad.index);
    geometry.setAttribute('position', quad.getAttribute('position'));
    geometry.instanceCount = capacity;
    this.attributes = LAYOUT.map((name) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
      a.setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute(name, a);
      return a;
    });
    // Unborn slots sit in the far past.
    for (let i = 0; i < capacity; i++) {
      this.attributes[0].setW(i, -1e4);
      this.attributes[1].setW(i, 1);
    }

    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      defines: { [look.toUpperCase()]: '' },
      uniforms: {
        ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
        ...glowUniforms,
        uTime: this.time,
      },
      fog: true,
      transparent: true,
      depthWrite: false,
      blending: look === 'smoke' ? THREE.NormalBlending : THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = look === 'smoke' ? 5 : 6;
    this.mesh.userData.effect = true;
    if (look !== 'smoke') markGlowing(this.mesh);
  }

  /** `age` starts a particle partway through its life, which smooths emission between frames. */
  emit(p: Particle, age = 0): void {
    const i = this.cursor;
    const [origin, velocity, shape, from, to] = this.attributes;
    const birth = this.time.value - age;
    origin.setXYZW(i, p.position.x, p.position.y, p.position.z, birth);
    velocity.setXYZW(i, p.velocity.x, p.velocity.y, p.velocity.z, p.life);
    shape.setXYZW(i, p.size[0], p.size[1], p.drag ?? 0, Math.random());
    from.setXYZW(i, ...p.from);
    to.setXYZW(i, ...p.to, p.gravity ?? 0);
    this.cursor = (i + 1) % this.capacity;
    this.written = Math.min(this.written + 1, this.capacity);
    this.lastDeath = Math.max(this.lastDeath, birth + p.life);
  }

  /**
   * Queues particles born since the last call for upload. Ranges add up until
   * the renderer consumes them, because one frame can hold several steps.
   */
  update(time: number): void {
    if (this.written > 0) {
      const start = this.cursor - this.written;
      for (const a of this.attributes) {
        if (start >= 0) a.addUpdateRange(start * 4, this.written * 4);
        else {
          a.addUpdateRange(0, this.cursor * 4);
          a.addUpdateRange((this.capacity + start) * 4, -start * 4);
        }
        a.needsUpdate = true;
      }
      this.written = 0;
    }
    this.time.value = time;
    this.mesh.visible = time < this.lastDeath;
  }

  clear(): void {
    const origin = this.attributes[0];
    for (let i = 0; i < this.capacity; i++) origin.setW(i, -1e4);
    origin.clearUpdateRanges();
    origin.addUpdateRange(0, this.capacity * 4);
    origin.needsUpdate = true;
    this.written = 0;
    this.lastDeath = 0;
  }
}
