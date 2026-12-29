import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Skins a surface over a list of cross-sections with equal point counts.
 * U runs along the sections and V around them, so brushed-metal grain follows the airframe.
 */
export function loft(sections: THREE.Vector3[][], options: { closed: boolean; caps?: boolean }): THREE.BufferGeometry {
  const rows = sections.length;
  const cols = sections[0].length;
  const wrap = options.closed ? cols + 1 : cols;
  const positions: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];

  sections.forEach((section, r) => {
    for (let c = 0; c < wrap; c++) {
      const p = section[c % cols];
      positions.push(p.x, p.y, p.z);
      uvs.push(r / (rows - 1), c / (wrap - 1));
    }
  });
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < wrap - 1; c++) {
      const a = r * wrap + c;
      const b = a + wrap;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  if (options.caps) {
    for (const r of [0, rows - 1]) {
      const base = positions.length / 3;
      const center = sections[r].reduce((s, p) => s.add(p), new THREE.Vector3()).divideScalar(cols);
      positions.push(center.x, center.y, center.z);
      uvs.push(0.5, 0.5);
      for (const p of sections[r]) {
        positions.push(p.x, p.y, p.z);
        uvs.push(0.5, 0.5);
      }
      for (let c = 0; c < cols; c++) {
        const p = base + 1 + c;
        const q = base + 1 + ((c + 1) % cols);
        if (r === 0) index.push(base, p, q);
        else index.push(base, q, p);
      }
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  if (options.closed) weldSeamNormals(g, rows, wrap);
  return g;
}

/** Averages normals where a closed section meets itself, which hides the UV seam. */
function weldSeamNormals(g: THREE.BufferGeometry, rows: number, wrap: number): void {
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let r = 0; r < rows; r++) {
    const i = r * wrap;
    const j = i + wrap - 1;
    a.fromBufferAttribute(n, i).add(b.fromBufferAttribute(n, j)).normalize();
    n.setXYZ(i, a.x, a.y, a.z);
    n.setXYZ(j, a.x, a.y, a.z);
  }
}

export interface Ring {
  z: number;
  rx: number;
  ry: number;
  y?: number;
  /** 2 is an ellipse, higher values are squarer. */
  power?: number;
}

/** Superellipse rings stacked along Z, nose first. */
export function ringLoft(rings: Ring[], segments = 28): THREE.BufferGeometry {
  return loft(
    rings.map(({ z, rx, ry, y = 0, power = 2 }) =>
      Array.from({ length: segments }, (_, i) => {
        const a = (i / segments) * Math.PI * 2;
        const c = Math.cos(a);
        const s = Math.sin(a);
        const e = 2 / power;
        return new THREE.Vector3(
          Math.sign(c) * Math.abs(c) ** e * rx,
          y + Math.sign(s) * Math.abs(s) ** e * ry,
          z,
        );
      }),
    ),
    { closed: true, caps: true },
  );
}

export interface WingStation {
  /** Leading edge position. */
  x: number;
  y: number;
  z: number;
  chord: number;
  /** Thickness as a fraction of chord. */
  thickness: number;
}

/** Symmetric aerofoil outline, from trailing edge over the top and back underneath. */
function aerofoil(points: number): [number, number][] {
  const half = Array.from({ length: points }, (_, i) => {
    const t = 0.5 * (1 + Math.cos((i / (points - 1)) * Math.PI));
    const y = 5 * (0.2969 * Math.sqrt(t) - 0.126 * t - 0.3516 * t ** 2 + 0.2843 * t ** 3 - 0.1036 * t ** 4);
    return [t, y] as [number, number];
  });
  const lower = half
    .slice(1, -1)
    .reverse()
    .map(([t, y]) => [t, -y] as [number, number]);
  return [...half, ...lower];
}

/** Lofts a wing through stations. `vertical` turns thickness sideways, for fins. */
export function wingLoft(stations: WingStation[], vertical = false): THREE.BufferGeometry {
  const profile = aerofoil(12);
  const g = loft(
    stations.map((s) =>
      profile.map(([t, y]) => {
        const offset = y * s.thickness * s.chord;
        return vertical
          ? new THREE.Vector3(s.x + offset, s.y, s.z + t * s.chord)
          : new THREE.Vector3(s.x, s.y + offset, s.z + t * s.chord);
      }),
    ),
    { closed: true, caps: true },
  );
  return orientOutward(g);
}

/** Flips triangle winding when the enclosed volume comes out negative, as it does for mirrored wings. */
export function orientOutward(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = g.getAttribute('position');
  const idx = g.index!;
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let volume = 0;
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(p, idx.getX(i));
    b.fromBufferAttribute(p, idx.getX(i + 1));
    c.fromBufferAttribute(p, idx.getX(i + 2));
    volume += a.dot(b.cross(c));
  }
  if (volume < 0) {
    for (let i = 0; i < idx.count; i += 3) {
      const t = idx.getX(i + 1);
      idx.setX(i + 1, idx.getX(i + 2));
      idx.setX(i + 2, t);
    }
    const n = g.getAttribute('normal');
    for (let i = 0; i < n.count; i++) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  }
  return g;
}

/** Keeps edges sharper than `angle` crisp, for the flat panels of a stealth airframe. */
export const crease = (g: THREE.BufferGeometry, angle = 0.42): THREE.BufferGeometry =>
  mergeVertices(toCreasedNormals(g, angle));

export interface HullStation {
  z: number;
  /** Half width and height of the chine, the sharp edge running down each side. */
  chine: number;
  chineY: number;
  top: number;
  bottom: number;
  /** Half widths of the flattened back and belly. */
  back: number;
  belly: number;
}

/** Fuselage with a hard chine, a rounded back and a flat belly. */
export function hullLoft(stations: HullStation[]): THREE.BufferGeometry {
  const sections = stations.map(({ z, chine, chineY, top, bottom, back, belly }) => {
    const p = (x: number, y: number) => new THREE.Vector3(x, y, z);
    const shoulderX = back + (chine - back) * 0.55;
    const shoulderY = chineY + (top - chineY) * 0.62;
    return [
      p(chine, chineY),
      p(shoulderX, shoulderY),
      p(back, top - (top - chineY) * 0.1),
      p(0, top),
      p(-back, top - (top - chineY) * 0.1),
      p(-shoulderX, shoulderY),
      p(-chine, chineY),
      p(-belly, bottom),
      p(belly, bottom),
    ];
  });
  return crease(orientOutward(loft(sections, { closed: true, caps: true })));
}
