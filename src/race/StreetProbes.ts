import * as THREE from 'three';
import type { GoldenHourLighting } from '../environment/GoldenHourLighting';
import { circuit } from './circuit';
import { reflection } from './carMaterials';

const COUNT = 14;
const SIZE = 128;

/**
 * High dynamic range pictures of the real street, taken all round the lap when
 * the game starts. The car's clear coat mirrors the two nearest, so walls,
 * windows and sky slide over the paint as it drives.
 */
export class StreetProbes {
  private readonly maps: (THREE.Texture | null)[] = new Array(COUNT).fill(null);
  private readonly generator: THREE.PMREMGenerator;
  private taken = 0;

  /** `sky` stands in until a stretch has been photographed. It must share the probes' size. */
  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly sky: THREE.Texture,
    private readonly shiny: readonly THREE.MeshPhysicalMaterial[],
  ) {
    this.generator = new THREE.PMREMGenerator(renderer);
    reflection.uEnvNext.value = sky;
    for (const m of shiny) {
      m.envMap = sky;
      m.envMapIntensity ??= 1;
    }
  }

  static readonly size = SIZE;

  get done(): boolean {
    return this.taken >= COUNT;
  }

  /** Photographs one more place. `hidden` must not appear in its own reflection. */
  capture(scene: THREE.Scene, lighting: GoldenHourLighting, hidden: readonly THREE.Object3D[], nearest: number): void {
    if (this.done) return;
    // Start where the player is, then work along the lap.
    const first = Math.round((circuit.wrapS(nearest) / circuit.length) * COUNT);
    const k = (first + this.taken++) % COUNT;
    const p = circuit.at((k / COUNT) * circuit.length);
    const at = new THREE.Vector3(p.x, p.y + 1.3, p.z);
    const seen = hidden.map((o) => o.visible);
    for (const o of hidden) o.visible = false;
    lighting.update(at, new THREE.Vector3(-Math.sin(p.heading), 0, -Math.cos(p.heading)));
    this.renderer.shadowMap.needsUpdate = true;
    this.maps[k] = this.generator.fromScene(scene, 0, 0.3, 4000, { size: SIZE, position: at }).texture;
    hidden.forEach((o, i) => (o.visible = seen[i]));
    if (this.done) this.generator.dispose();
  }

  update(s: number): void {
    const u = (circuit.wrapS(s) / circuit.length) * COUNT;
    const i = Math.floor(u) % COUNT;
    const here = this.maps[i] ?? this.sky;
    for (const m of this.shiny) m.envMap = here;
    reflection.uEnvNext.value = this.maps[(i + 1) % COUNT] ?? this.sky;
    reflection.uEnvMix.value = u - Math.floor(u);
  }
}
