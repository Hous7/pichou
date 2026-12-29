import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { GLOW_LAYER, glowUniforms } from '../effects/glow';
import { BLOOM_DOWN, BLOOM_UP, FULLSCREEN_VERTEX, GRADE, RADIAL_BLUR } from './shaders';

const BLOOM_MIPS = 6;

function pass(fragmentShader: string, uniforms: Record<string, unknown>, additive = false) {
  const material = new THREE.ShaderMaterial({
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader,
    uniforms: Object.fromEntries(Object.entries(uniforms).map(([k, value]) => [k, { value }])),
    depthTest: false,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NoBlending,
    transparent: additive,
  });
  return { material, quad: new FullScreenQuad(material), uniforms: material.uniforms };
}

const hdrTarget = (samples = 0) => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples });

export interface FrameLook {
  /** 0 at cruise, 1 at full boost. */
  speed: number;
  /** Where the aircraft is heading, in 0..1 screen space. */
  vanishingPoint: THREE.Vector2;
}

/**
 * scene (HDR, MSAA) -> glow layer with depth test -> bloom mips
 *                   -> peripheral radial blur -> composite and grade -> screen
 */
export class PostPipeline {
  bloomEnabled = true;
  blurEnabled = true;
  gradeEnabled = true;

  private readonly scene = hdrTarget(4);
  private readonly glow = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  private readonly blurred = hdrTarget();
  private readonly mips = Array.from(
    { length: BLOOM_MIPS },
    () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }),
  );
  private readonly down = pass(BLOOM_DOWN, { tInput: null, uTexel: new THREE.Vector2() });
  private readonly up = pass(BLOOM_UP, { tInput: null, uTexel: new THREE.Vector2(), uWeight: 1 }, true);
  private readonly blur = pass(RADIAL_BLUR, {
    tInput: null,
    uCenter: new THREE.Vector2(0.5, 0.5),
    uAspect: 1,
    uStrength: 0,
  });
  private readonly grade = pass(GRADE, {
    tInput: null,
    tBloom: null,
    uBloom: 0,
    uExposure: 0.92,
    uGrade: 1,
    uAspect: 1,
  });

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.scene.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    // Tone mapping happens once, in the grade pass.
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;
    // Shadows are rendered once per frame, not again for the glow pass.
    renderer.shadowMap.autoUpdate = false;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(2, Math.floor(width));
    const h = Math.max(2, Math.floor(height));
    this.scene.setSize(w, h);
    this.blurred.setSize(w, h);
    this.glow.setSize(w >> 1, h >> 1);
    this.mips.forEach((m, i) => m.setSize(Math.max(1, w >> (i + 2)), Math.max(1, h >> (i + 2))));
    this.blur.uniforms.uAspect.value = this.grade.uniforms.uAspect.value = w / h;
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, look: FrameLook): void {
    const { renderer } = this;
    renderer.shadowMap.needsUpdate = true;
    glowUniforms.uGlowPass.value = 0;
    glowUniforms.uSceneDepth.value = null;
    renderer.setRenderTarget(this.scene);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, camera);

    if (this.bloomEnabled) this.renderBloom(scene, camera);

    let frame: THREE.Texture = this.scene.texture;
    if (this.blurEnabled && look.speed > 0.02) {
      const u = this.blur.uniforms;
      u.tInput.value = frame;
      (u.uCenter.value as THREE.Vector2).copy(look.vanishingPoint);
      u.uStrength.value = 0.17 * look.speed * look.speed;
      this.draw(this.blur, this.blurred);
      frame = this.blurred.texture;
    }

    const g = this.grade.uniforms;
    g.tInput.value = frame;
    g.tBloom.value = this.mips[0].texture;
    g.uBloom.value = this.bloomEnabled ? 0.34 : 0;
    g.uGrade.value = this.gradeEnabled ? 1 : 0;
    this.draw(this.grade, null);
  }

  private renderBloom(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const { renderer, glow, mips } = this;
    glowUniforms.uGlowPass.value = 1;
    glowUniforms.uSceneDepth.value = this.scene.depthTexture;
    glowUniforms.uGlowResolution.value.set(glow.width, glow.height);
    const mask = camera.layers.mask;
    camera.layers.set(GLOW_LAYER);
    scene.matrixWorldAutoUpdate = false;
    renderer.setRenderTarget(glow);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(scene, camera);
    scene.matrixWorldAutoUpdate = true;
    camera.layers.mask = mask;
    glowUniforms.uGlowPass.value = 0;
    glowUniforms.uSceneDepth.value = null;

    let source = glow;
    for (const mip of mips) {
      this.down.uniforms.tInput.value = source.texture;
      this.down.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      this.draw(this.down, mip);
      source = mip;
    }
    for (let i = mips.length - 1; i > 0; i--) {
      this.up.uniforms.tInput.value = mips[i].texture;
      this.up.uniforms.uTexel.value.set(1 / mips[i].width, 1 / mips[i].height);
      this.up.uniforms.uWeight.value = 0.85;
      this.draw(this.up, mips[i - 1]);
    }
  }

  private draw(p: ReturnType<typeof pass>, target: THREE.WebGLRenderTarget | null): void {
    this.renderer.setRenderTarget(target);
    p.quad.render(this.renderer);
  }
}
