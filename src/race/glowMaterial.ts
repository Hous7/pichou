import * as THREE from 'three';
import { GLOW_PARS_FRAGMENT, glowUniforms, markGlowing } from '../effects/glow';

/** Unlit HDR colour that also feeds the bloom pass. Works for plain and instanced meshes. */
export function createGlowMaterial(color: THREE.ColorRepresentation, intensity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      ...glowUniforms,
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: intensity },
    },
    vertexShader: /* glsl */ `
#include <fog_pars_vertex>
void main() {
  vec4 p = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    p = instanceMatrix * p;
  #endif
  vec4 mvPosition = modelViewMatrix * p;
  #include <fog_vertex>
  gl_Position = projectionMatrix * mvPosition;
}`,
    fragmentShader: /* glsl */ `
uniform vec3 uColor;
uniform float uIntensity;
${GLOW_PARS_FRAGMENT}
#include <fog_pars_fragment>
void main() {
  glowDepthTest();
  gl_FragColor = vec4(uColor * uIntensity, 1.0);
  #include <fog_fragment>
}`,
    fog: true,
  });
}

export function glowMesh(geometry: THREE.BufferGeometry, material: THREE.ShaderMaterial): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.effect = true;
  markGlowing(mesh);
  return mesh;
}
