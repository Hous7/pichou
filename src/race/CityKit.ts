import * as THREE from 'three';
import { NOISE_GLSL } from '../environment/atmosphere';

/** Surface kinds the city shader knows about. */
export const FINISH = { plaster: 0, gloss: 1, stone: 2, tile: 3 } as const;

export const WALL = {
  white: 0xf4efe6,
  cream: 0xeadfc8,
  ochre: 0xd9b27a,
  sand: 0xcfae84,
  rose: 0xdca58e,
  bare: 0xb39a7e,
} as const;

export const BLUE = 0x2f8fb8;
export const TURQUOISE = 0x2ba393;

/**
 * Collects boxes, panels and loose geometry in local frames and bakes them into
 * a few flat-shaded meshes, one per stretch of road, so the camera can cull them.
 */
export class CityKit {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private finishes: number[] = [];
  private readonly buckets = new Map<number, [number[], number[], number[], number[]]>();
  private ox = 0;
  private oy = 0;
  private oz = 0;
  private c = 1;
  private s = 0;
  private yaw = 0;
  private readonly color = new THREE.Color();

  /** Selects the output mesh and the local frame. Local +Z faces `yaw`. */
  frame(bucket: number, x: number, y: number, z: number, yaw: number): this {
    let b = this.buckets.get(bucket);
    if (!b) this.buckets.set(bucket, (b = [[], [], [], []]));
    [this.positions, this.normals, this.colors, this.finishes] = b;
    this.ox = x;
    this.oy = y;
    this.oz = z;
    this.yaw = yaw;
    this.c = Math.cos(yaw);
    this.s = Math.sin(yaw);
    return this;
  }

  private vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, finish: number): void {
    const { c, s } = this;
    this.positions.push(this.ox + x * c + z * s, this.oy + y, this.oz - x * s + z * c);
    this.normals.push(nx * c + nz * s, ny, -nx * s + nz * c);
    this.colors.push(this.color.r, this.color.g, this.color.b);
    this.finishes.push(finish);
  }

  private quad(p: number[][], n: number[], finish: number): void {
    for (const i of [0, 1, 2, 0, 2, 3]) this.vertex(p[i][0], p[i][1], p[i][2], n[0], n[1], n[2], finish);
  }

  /** Box standing on `y`, centred on x and z. */
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: number, finish: number = FINISH.plaster, tone = 1): this {
    this.color.set(color).multiplyScalar(tone);
    const a = x - w / 2;
    const b = x + w / 2;
    const e = y + h;
    const f = z - d / 2;
    const g = z + d / 2;
    this.quad([[a, y, g], [b, y, g], [b, e, g], [a, e, g]], [0, 0, 1], finish);
    this.quad([[b, y, f], [a, y, f], [a, e, f], [b, e, f]], [0, 0, -1], finish);
    this.quad([[b, y, g], [b, y, f], [b, e, f], [b, e, g]], [1, 0, 0], finish);
    this.quad([[a, y, f], [a, y, g], [a, e, g], [a, e, f]], [-1, 0, 0], finish);
    this.quad([[a, e, g], [b, e, g], [b, e, f], [a, e, f]], [0, 1, 0], finish);
    this.quad([[a, y, f], [b, y, f], [b, y, g], [a, y, g]], [0, -1, 0], finish);
    return this;
  }

  /** Any geometry, given in the local frame. */
  add(geometry: THREE.BufferGeometry, color: number, finish: number = FINISH.plaster, tone = 1): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    this.color.set(color).multiplyScalar(tone);
    for (let i = 0; i < p.count; i++) this.vertex(p.getX(i), p.getY(i), p.getZ(i), n.getX(i), n.getY(i), n.getZ(i), finish);
    return this;
  }

  /** Round-headed panel facing local +Z. */
  arch(w: number, h: number, x: number, y: number, z: number, color: number, finish: number = FINISH.plaster): this {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(w / 2, 0);
    shape.lineTo(w / 2, h - w / 2);
    shape.absarc(0, h - w / 2, w / 2, 0, Math.PI, false);
    shape.lineTo(-w / 2, 0);
    return this.add(new THREE.ShapeGeometry(shape, 8).translate(x, y, z), color, finish);
  }

  /** World position of a local point, for things placed as instances. */
  world(x: number, y: number, z: number): THREE.Vector3 {
    return new THREE.Vector3(this.ox + x * this.c + z * this.s, this.oy + y, this.oz - x * this.s + z * this.c);
  }

  get facing(): number {
    return this.yaw;
  }

  build(material: THREE.Material): THREE.Group {
    const group = new THREE.Group();
    for (const [positions, normals, colors, finishes] of this.buckets.values()) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
      g.setAttribute('finish', new THREE.Float32BufferAttribute(finishes, 1));
      const mesh = new THREE.Mesh(g, material);
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }
}

/** Weathered lime plaster, glossy paint and glass, dressed stone, and roof tiles. */
export function createCityMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, envMapIntensity: 0.75, side: THREE.DoubleSide });
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float finish;\nvarying float vFinish;\nvarying vec3 vCity;\nvarying vec3 vFace;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish = finish;\nvCity = position;\nvFace = normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vFinish;\nvarying vec3 vCity;\nvarying vec3 vFace;\n${NOISE_GLSL}`)
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
float reach = length(vViewPosition);
float along = abs(vFace.x) > abs(vFace.z) ? vCity.z : vCity.x;
if (vFinish < 0.5) {
  // Sun-bleached patches, rain streaks and grime.
  float patchy = kefFbm(vec2(along, vCity.y) * 0.33);
  float streak = kefNoise(vec2(along * 2.4, vCity.y * 0.22));
  diffuseColor.rgb *= 0.86 + 0.24 * patchy;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.78, 0.70, 0.60), smoothstep(0.58, 0.95, streak) * 0.5 * (1.0 - abs(vFace.y)));
  float grit = kefNoise(vec2(along, vCity.y) * 13.0);
  diffuseColor.rgb *= 1.0 - 0.07 * grit * smoothstep(60.0, 10.0, reach);
} else if (vFinish > 1.5 && vFinish < 2.5) {
  float row = floor(vCity.y / 0.42);
  float u = along / 0.8 + 0.5 * mod(row, 2.0);
  vec2 cell = vec2(floor(u), row);
  vec2 f = abs(vec2(fract(u), fract(vCity.y / 0.42)) - 0.5);
  float near = smoothstep(120.0, 30.0, reach) * (1.0 - step(0.7, abs(vFace.y)));
  diffuseColor.rgb *= mix(1.0, 0.78 + 0.40 * kefHash(cell), near);
  diffuseColor.rgb *= 1.0 - 0.38 * near * smoothstep(0.43, 0.49, max(f.x, f.y * 0.98));
  diffuseColor.rgb *= 0.88 + 0.24 * kefFbm(vec2(along, vCity.y) * 0.4);
} else if (vFinish > 2.5) {
  diffuseColor.rgb *= 0.80 + 0.28 * smoothstep(0.1, 0.5, abs(fract((vCity.x + vCity.z) * 2.2) - 0.5)) + 0.12 * kefNoise(vCity.xz * 3.0);
}`,
      )
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif (vFinish > 0.5 && vFinish < 1.5) roughnessFactor = 0.22;');
  };
  return m;
}
