import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../../core/math';

/** Axis-aligned solid in landmark space, used for collisions. */
export interface Solid {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  top: number;
}

export const STONE = {
  ochre: 0xd4ae80,
  darkOchre: 0xbd966a,
  limestone: 0xd3bb94,
  weathered: 0xb59b77,
  white: 0xf5efe4,
  shade: 0x2b211a,
  tile: 0xa8492c,
  glaze: 0x5f9478,
  gold: 0xf0d795,
  water: 0x2f5a5c,
} as const;

/** Foundations reach this far below the pad so walls never float. */
const FOOTING = 9;

/** Modular masonry parts, merged into one flat-shaded mesh per landmark. */
export class StoneKit {
  readonly solids: Solid[] = [];
  private readonly parts: THREE.BufferGeometry[] = [];

  /** Adds any geometry with a base colour and a slight per-part tone shift. */
  add(geometry: THREE.BufferGeometry, color: number): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g.computeVertexNormals();
    const tone = 0.93 + 0.12 * hash2(this.parts.length, 17);
    const c = new THREE.Color(color).multiplyScalar(tone);
    const count = g.getAttribute('position').count;
    const colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colors.set([c.r, c.g, c.b], i * 3);
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.parts.push(g);
    return this;
  }

  /** Box standing on `y`. */
  box(w: number, h: number, d: number, x: number, y: number, z: number, color: number, ry = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d).rotateY(ry).translate(x, y + h / 2, z), color);
  }

  /** Box with a footing that also blocks the aircraft. */
  block(w: number, h: number, d: number, x: number, z: number, color: number): this {
    this.solids.push({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2, top: h });
    return this.box(w, h + FOOTING, d, x, -FOOTING, z, color);
  }

  /** Prism or cylinder standing on `y`. */
  drum(r0: number, r1: number, h: number, sides: number, x: number, y: number, z: number, color: number): this {
    return this.add(
      new THREE.CylinderGeometry(r1, r0, h, sides).rotateY(Math.PI / sides).translate(x, y + h / 2, z),
      color,
    );
  }

  tower(r: number, h: number, sides: number, x: number, z: number, color: number): this {
    this.solids.push({ minX: x - r, maxX: x + r, minZ: z - r, maxZ: z + r, top: h });
    return this.drum(r * 1.08, r, h + FOOTING, sides, x, -FOOTING, z, color);
  }

  /** Row of rounded, pointed merlons between two points, as on the Kasbah walls. */
  merlons(x0: number, z0: number, x1: number, z1: number, y: number, color: number, pitch = 2.6, height = 2.1): this {
    const length = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.floor(length / pitch));
    const ry = -Math.atan2(z1 - z0, x1 - x0);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      this.box(pitch * 0.6, height * 0.6, 0.9, x, y, z, color, ry);
      this.add(
        new THREE.ConeGeometry(pitch * 0.42, height * 0.5, 4)
          .rotateY(Math.PI / 4)
          .scale(1, 1, 0.65)
          .rotateY(ry)
          .translate(x, y + height * 0.85, z),
        color,
      );
    }
    return this;
  }

  merlonRing(w: number, d: number, x: number, z: number, y: number, color: number, pitch?: number, height?: number): this {
    const a = w / 2 - 0.45;
    const b = d / 2 - 0.45;
    this.merlons(x - a, z - b, x + a, z - b, y, color, pitch, height);
    this.merlons(x - a, z + b, x + a, z + b, y, color, pitch, height);
    this.merlons(x - a, z - b, x - a, z + b, y, color, pitch, height);
    return this.merlons(x + a, z - b, x + a, z + b, y, color, pitch, height);
  }

  /** Column with plinth and capital. `broken` ones stop short without a capital. */
  column(x: number, z: number, h: number, r: number, color: number, y = 0, broken = false): this {
    this.box(r * 3, r * 0.8, r * 3, x, y, z, color);
    this.drum(r, broken ? r * 0.92 : r * 0.84, h, 10, x, y + r * 0.8, z, color);
    if (!broken) {
      this.drum(r * 0.9, r * 1.5, r * 1.3, 8, x, y + h + r * 0.8, z, color);
      this.box(r * 3, r * 0.6, r * 3, x, y + h + r * 2.1, z, color);
    }
    return this;
  }

  /** Dome on `y`. With `ribs`, the surface is gored like the domes of Sidi Bou Makhlouf. */
  dome(r: number, x: number, y: number, z: number, color: number, ribs = 0, stretch = 1.08): this {
    const around = ribs ? ribs * 4 : 28;
    const g = new THREE.SphereGeometry(r, around, 14, 0, Math.PI * 2, 0, Math.PI / 2);
    if (ribs) {
      const p = g.getAttribute('position');
      for (let i = 0; i < p.count; i++) {
        const a = Math.atan2(p.getZ(i), p.getX(i));
        const k = 1 - 0.055 * (1 - Math.abs(Math.sin((a * ribs) / 2))) ** 1.5 * (1 - (p.getY(i) / r) ** 6);
        p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k);
      }
    }
    return this.add(g.scale(1, stretch, 1).translate(x, y, z), color);
  }

  /** Stacked spheres and a crescent. */
  finial(x: number, y: number, z: number, s = 1): this {
    this.drum(0.12 * s, 0.08 * s, 3.2 * s, 6, x, y, z, STONE.shade);
    for (const [r, h] of [[0.5, 0.6], [0.34, 1.4], [0.22, 2.0]]) {
      this.add(new THREE.SphereGeometry(r * s, 8, 6).translate(x, y + h * s, z), STONE.shade);
    }
    return this.add(
      new THREE.TorusGeometry(0.5 * s, 0.1 * s, 5, 12, Math.PI * 1.6).rotateZ(Math.PI * 0.7).translate(x, y + 3.6 * s, z),
      STONE.gold,
    );
  }

  /** Wall along local X pierced by round arches, then turned and placed. */
  arcade(
    spec: { length: number; height: number; depth: number; arches: number; opening?: number; ruin?: number },
    x: number,
    y: number,
    z: number,
    ry: number,
    color: number,
  ): this {
    const { length, height, depth, arches, opening = 0.62, ruin = 0 } = spec;
    const bay = length / arches;
    const r = (bay * opening) / 2;
    const spring = Math.max(0.5, Math.min(height - r - height * 0.14, height * 0.62));
    const shape = new THREE.Shape();
    shape.moveTo(-length / 2, -4);
    for (let i = 0; i < arches; i++) {
      // Openings run through the base so light passes to the ground.
      const c = -length / 2 + bay * (i + 0.5);
      shape.lineTo(c - r, -4);
      shape.lineTo(c - r, spring);
      shape.absarc(c, spring, r, Math.PI, 0, true);
      shape.lineTo(c + r, -4);
    }
    shape.lineTo(length / 2, -4);
    const steps = ruin ? arches * 3 : 1;
    for (let i = 0; i <= steps; i++) {
      const drop = ruin ? ruin * hash2(i, Math.round(x + z), 9) * (height - spring - r) * 0.9 : 0;
      shape.lineTo(length / 2 - (length * i) / steps, height - drop);
    }
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 7 });
    this.solids.push(rotatedBounds(length, depth, x, z, ry, y + height));
    return this.add(g.translate(0, 0, -depth / 2).rotateY(ry).translate(x, y, z), color);
  }

  /** Dark arched panel set on a wall, facing local +Z before rotation. */
  niche(w: number, h: number, x: number, y: number, z: number, ry: number, color: number = STONE.shade): this {
    const shape = new THREE.Shape();
    shape.moveTo(-w / 2, 0);
    shape.lineTo(-w / 2, h - w / 2);
    shape.absarc(0, h - w / 2, w / 2, Math.PI, 0, true);
    shape.lineTo(w / 2, 0);
    return this.add(new THREE.ShapeGeometry(shape, 6).rotateY(ry).translate(x, y, z), color);
  }

  build(material: THREE.Material): THREE.Mesh {
    const geometry = mergeGeometries(this.parts);
    geometry.computeBoundingSphere();
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  }
}

function rotatedBounds(w: number, d: number, x: number, z: number, ry: number, top: number): Solid {
  const c = Math.abs(Math.cos(ry));
  const s = Math.abs(Math.sin(ry));
  const hx = (w * c + d * s) / 2;
  const hz = (w * s + d * c) / 2;
  return { minX: x - hx, maxX: x + hx, minZ: z - hz, maxZ: z + hz, top };
}
