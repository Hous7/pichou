import * as THREE from 'three';
import { lerp } from '../core/math';
import { NOISE_GLSL } from '../environment/atmosphere';
import { GLOW_PARS_FRAGMENT, glowUniforms, markGlowing } from './glow';

const VERTEX = /* glsl */ `
varying float vAlong;
varying float vFacing;
varying float vAngle;
void main() {
  vAlong = uv.y;
  vAngle = uv.x;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vFacing = abs(dot(n, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;

const FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uPower;
uniform float uCore;
varying float vAlong;
varying float vFacing;
varying float vAngle;
${NOISE_GLSL}
${GLOW_PARS_FRAGMENT}
void main() {
  glowDepthTest();
  float t = vAlong;
  float flicker = kefNoise(vec2(vAngle * 14.0, t * 7.0 - uTime * 34.0));
  float body = pow(1.0 - t, 1.7) * smoothstep(0.0, 0.05, t + 0.02);
  float diamonds = pow(0.5 + 0.5 * sin(t * 46.0 - 0.6), 4.0) * uPower * (1.0 - t);
  vec3 idle = mix(vec3(1.0, 0.42, 0.13), vec3(0.9, 0.18, 0.04), t);
  vec3 burn = mix(vec3(0.55, 0.72, 1.5), vec3(1.6, 0.42, 0.10), smoothstep(0.05, 0.5, t));
  vec3 col = mix(idle, burn, uPower) + vec3(1.4, 1.0, 0.7) * diamonds;
  float strength = mix(0.9, 2.9, uPower) * mix(1.0, 2.6, uCore);
  float a = body * pow(vFacing, 1.4) * (0.62 + 0.6 * flicker);
  gl_FragColor = vec4(col * strength * a, 1.0);
}`;

/** Exhaust plume: a soft outer cone around a hot core, with shock diamonds on boost. */
export class ThrusterFlame {
  readonly group = new THREE.Group();
  private readonly uniforms = { uTime: { value: 0 }, uPower: { value: 0 } };
  private readonly outer: THREE.Mesh;
  private readonly core: THREE.Mesh;

  constructor() {
    this.outer = this.cone(0.38, 0.1, 0);
    this.core = this.cone(0.22, 0.02, 1);
    this.group.add(this.outer, this.core);
  }

  private cone(r0: number, r1: number, core: number): THREE.Mesh {
    // Unit length along +Z, with uv.y running from nozzle to tip.
    const g = new THREE.CylinderGeometry(r1, r0, 1, 24, 14, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
    const mesh = new THREE.Mesh(
      g,
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: { ...glowUniforms, ...this.uniforms, uCore: { value: core } },
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mesh.renderOrder = 7;
    mesh.userData.effect = true;
    markGlowing(mesh);
    return mesh;
  }

  update(power: number, time: number): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uPower.value = power;
    const pulse = 1 + 0.05 * Math.sin(time * 61);
    this.outer.scale.set(lerp(0.9, 1.15, power), lerp(0.9, 1.15, power), lerp(1.7, 6.4, power) * pulse);
    this.core.scale.set(1, 1, lerp(0.9, 3.8, power) * pulse);
  }
}
