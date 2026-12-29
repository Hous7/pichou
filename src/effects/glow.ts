import * as THREE from 'three';

/**
 * Selective bloom works by layer. Only objects marked with `markGlowing` are
 * drawn into the bloom buffer, and their shaders test against the scene depth
 * texture so terrain and the aircraft still hide them.
 */
export const GLOW_LAYER = 1;

export const glowUniforms = {
  uGlowPass: { value: 0 },
  uSceneDepth: { value: null as THREE.Texture | null },
  uGlowResolution: { value: new THREE.Vector2(1, 1) },
};

export const GLOW_PARS_FRAGMENT = /* glsl */ `
uniform float uGlowPass;
uniform sampler2D uSceneDepth;
uniform vec2 uGlowResolution;
void glowDepthTest() {
  if (uGlowPass > 0.5) {
    float sceneDepth = texture2D(uSceneDepth, gl_FragCoord.xy / uGlowResolution).r;
    if (gl_FragCoord.z > sceneDepth + 0.000002) discard;
  }
}
`;

export function markGlowing(object: THREE.Object3D): void {
  object.layers.enable(GLOW_LAYER);
}
