import * as THREE from 'three';
import { GLOW_PARS_FRAGMENT, glowUniforms, markGlowing } from '../effects/glow';
import { ATMOSPHERE_GLSL, NOISE_GLSL } from './atmosphere';
import { SUN_DIRECTION } from './sun';

const DOME_VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
  gl_Position.z = gl_Position.w; // pin to the far plane
}`;

const DOME_FRAGMENT = /* glsl */ `
varying vec3 vDir;
uniform float uTime;
uniform float uGround;
${NOISE_GLSL}
${ATMOSPHERE_GLSL}
void main() {
  vec3 dir = normalize(vDir);
  vec3 sky = kefAtmosphere(vec3(dir.x, max(dir.y, 0.0), dir.z));
  if (dir.y > 0.015) {
    // Thin cirrus, stretched along the wind and lit from below by the sun.
    vec2 uv = dir.xz / (dir.y + 0.09);
    uv = mat2(0.86, -0.5, 0.5, 0.86) * uv * vec2(0.55, 1.7) + vec2(uTime * 0.004, 40.0);
    float cover = kefFbm(uv + 1.3 * kefFbm(uv * 0.6 + 90.0));
    float cloud = smoothstep(0.48, 0.86, cover) * smoothstep(0.02, 0.16, dir.y);
    float toSun = max(dot(dir, KEF_SUN), 0.0);
    vec3 lit = mix(vec3(0.62, 0.42, 0.42), vec3(1.5, 0.82, 0.42), pow(toSun, 3.0));
    sky = mix(sky, lit, cloud * 0.62);
  }
  // The environment probe needs sunlit land under the horizon for metal reflections.
  vec3 land = mix(vec3(0.30, 0.17, 0.09), vec3(0.11, 0.075, 0.05), smoothstep(0.0, -0.6, dir.y));
  sky = mix(sky, land, uGround * smoothstep(0.01, -0.05, dir.y));
  gl_FragColor = vec4(sky, 1.0);
}`;

const SUN_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * (modelMatrix * vec4(position, 0.0)).xyz, 1.0);
  gl_Position.z = gl_Position.w;
}`;

const SUN_FRAGMENT = /* glsl */ `
varying vec2 vUv;
${GLOW_PARS_FRAGMENT}
void main() {
  glowDepthTest();
  float r = length(vUv);
  float disc = smoothstep(0.30, 0.26, r);
  float corona = pow(max(1.0 - r, 0.0), 4.0) * 0.55;
  vec3 col = vec3(1.0, 0.72, 0.38) * disc * 15.0 + vec3(1.0, 0.52, 0.2) * corona;
  gl_FragColor = vec4(col, 1.0);
}`;

function createDomeMaterial(ground: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: DOME_VERTEX,
    fragmentShader: DOME_FRAGMENT,
    uniforms: { uTime: { value: 0 }, uGround: { value: ground } },
    side: THREE.BackSide,
    depthWrite: false,
  });
}

/** Golden hour sky dome with a separate sun disc, so bloom can pick out the sun alone. */
export class Sky {
  readonly group = new THREE.Group();
  private readonly dome = createDomeMaterial(0);

  constructor() {
    const domeMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), this.dome);
    domeMesh.frustumCulled = false;
    domeMesh.renderOrder = -10;

    const sun = new THREE.Mesh(
      new THREE.PlaneGeometry(0.16, 0.16),
      new THREE.ShaderMaterial({
        vertexShader: SUN_VERTEX,
        fragmentShader: SUN_FRAGMENT,
        uniforms: glowUniforms,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
      }),
    );
    // The shaders ignore translation, so vertices need to sit on the sky sphere.
    const toSun = new THREE.Vector3().copy(SUN_DIRECTION);
    const facing = new THREE.Matrix4().lookAt(new THREE.Vector3(), toSun, new THREE.Vector3(0, 1, 0));
    sun.geometry.applyMatrix4(facing).translate(toSun.x, toSun.y, toSun.z);
    sun.frustumCulled = false;
    sun.renderOrder = -9;
    markGlowing(sun);

    this.group.add(domeMesh, sun);
  }

  update(time: number): void {
    this.dome.uniforms.uTime.value = time;
  }

  /** Prefiltered environment map used for metal and glass reflections. */
  static createEnvironment(renderer: THREE.WebGLRenderer, size = 256): THREE.Texture {
    const scene = new THREE.Scene();
    const material = createDomeMaterial(1);
    const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), material);
    mesh.frustumCulled = false;
    scene.add(mesh);
    const generator = new THREE.PMREMGenerator(renderer);
    const texture = generator.fromScene(scene, 0, 0.1, 10, { size }).texture;
    generator.dispose();
    mesh.geometry.dispose();
    material.dispose();
    return texture;
  }
}
