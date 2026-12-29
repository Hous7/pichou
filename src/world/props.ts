import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../core/math';
import { HOUSE_STRIDE, ROOF, STREET_LOD, TREE_STRIDE, type ChunkData } from './chunkBuilder';

function tinted(geometry: THREE.BufferGeometry, color: number, shadeByHeight = 0): THREE.BufferGeometry {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  const c = new THREE.Color(color);
  const pos = g.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = 1 + shadeByHeight * (pos.getY(i) - 3.5);
    colors.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function oliveGeometry(): THREE.BufferGeometry {
  const blob = (r: number, x: number, y: number, z: number, squash: number) =>
    tinted(new THREE.IcosahedronGeometry(r, 0).scale(1, squash, 1).rotateY(x * 3 + z).translate(x, y, z), 0x7d8656, 0.14);
  return mergeGeometries([
    tinted(new THREE.CylinderGeometry(0.28, 0.5, 2.4, 5, 1, true).translate(0, 1.2, 0), 0x57422f),
    blob(2.5, 0, 3.9, 0, 0.78),
    blob(1.7, 1.6, 3.4, 0.7, 0.8),
    blob(1.6, -1.3, 3.3, -1.1, 0.85),
  ]);
}

/** Cypress: stacked narrow cones, as on the Kasbah slopes. */
export function cypressGeometry(): THREE.BufferGeometry {
  return mergeGeometries([
    tinted(new THREE.CylinderGeometry(0.22, 0.32, 1.6, 5, 1, true).translate(0, 0.8, 0), 0x4a382a),
    tinted(new THREE.ConeGeometry(1.9, 6.5, 7).translate(0, 4.2, 0), 0x3f5330, 0.05),
    tinted(new THREE.ConeGeometry(1.45, 6, 7).rotateY(0.5).translate(0, 7.4, 0), 0x455b34, 0.03),
    tinted(new THREE.ConeGeometry(0.85, 4.5, 6).translate(0, 10.6, 0), 0x4c6339, 0.02),
  ]);
}

const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) =>
  tinted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);

/** Unit house shell. Pale vertex colours let the instance colour pick white, ochre or bare render. */
const houseShell = (): THREE.BufferGeometry =>
  mergeGeometries([
    // Walls run below grade so houses sit on slopes without gaps.
    box(1, 1.8, 1, 0, 0.1, 0, 0xffffff),
    box(1.03, 0.07, 0.06, 0, 1.03, 0.485, 0xffffff),
    box(1.03, 0.07, 0.06, 0, 1.03, -0.485, 0xffffff),
    box(0.06, 0.07, 1.03, 0.485, 1.03, 0, 0xffffff),
    box(0.06, 0.07, 1.03, -0.485, 1.03, 0, 0xffffff),
    tinted(new THREE.PlaneGeometry(0.9, 0.9).rotateX(-Math.PI / 2).translate(0, 1.004, 0), 0xc9b39a),
  ]);

/** Blue doors and shutters on all four sides, drawn untinted. */
function houseTrim(): THREE.BufferGeometry {
  const panel = (w: number, h: number, x: number, y: number, side: number, hex: number) =>
    tinted(new THREE.PlaneGeometry(w, h).translate(x, y, 0.506).rotateY((side * Math.PI) / 2), hex);
  const blue = 0x58b0d6;
  const dark = 0x2c3b45;
  return mergeGeometries([
    panel(0.15, 0.4, 0.1, 0.2, 0, blue),
    panel(0.11, 0.18, -0.25, 0.66, 0, blue),
    panel(0.11, 0.18, 0.3, 0.7, 0, blue),
    panel(0.11, 0.18, -0.2, 0.66, 1, dark),
    panel(0.11, 0.18, 0.2, 0.66, 1, blue),
    panel(0.15, 0.4, -0.15, 0.2, 2, blue),
    panel(0.11, 0.18, 0.2, 0.66, 2, blue),
    panel(0.11, 0.18, 0, 0.66, 3, dark),
  ]);
}

const tileRoof = (): THREE.BufferGeometry =>
  tinted(new THREE.ConeGeometry(0.78, 0.34, 4, 1).rotateY(Math.PI / 4).translate(0, 1.21, 0), 0xa8492c);

const domeRoof = (): THREE.BufferGeometry =>
  tinted(new THREE.SphereGeometry(0.42, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.0, 0), 0xf3ece0);

/** Wall colours sampled by eye from photos of the old city. */
const RENDERS = [0xf6f3ec, 0xf6f3ec, 0xf0ebe0, 0xece4d4, 0xe3cfa8, 0xd6b484, 0xc6b49c, 0xe8d8bd].map(
  (hex) => new THREE.Color(hex),
);

const dummy = new THREE.Object3D();
const color = new THREE.Color();

type Tint = (index: number, out: THREE.Color) => void;

/** Shared geometry and materials for everything scattered per chunk. */
export class PropFactory {
  private readonly olive = oliveGeometry();
  private readonly cypress = cypressGeometry();
  private readonly shell = houseShell();
  private readonly trim = houseTrim();
  private readonly tiles = tileRoof();
  private readonly dome = domeRoof();
  private readonly foliage = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, envMapIntensity: 0.6 });
  private readonly plaster = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, envMapIntensity: 0.6 });

  create(data: ChunkData): THREE.InstancedMesh[] {
    const leafTint =
      (seed: number): Tint =>
      (i, out) => {
        const v = hash2(i, data.cx + seed, data.cz);
        out.setRGB(0.8 + 0.35 * v, 0.85 + 0.25 * v, 0.8 + 0.2 * v);
      };
    const wallTint: Tint = (i, out) => {
      const pick = hash2(i, data.cx, data.cz + 91);
      out.copy(RENDERS[Math.floor(pick * RENDERS.length)]).multiplyScalar(0.88 + 0.12 * hash2(i, data.cx, 5));
    };
    const roofed = (kind: number) => {
      const out: number[] = [];
      for (let o = 0; o < data.houses.length; o += HOUSE_STRIDE) if (data.houses[o + 7] === kind) out.push(o);
      return out;
    };
    const houses = Array.from({ length: data.houses.length / HOUSE_STRIDE }, (_, i) => i * HOUSE_STRIDE);

    return [
      // Far trees skip the shadow pass. At that range their shadows are a few pixels.
      this.scatterPlants(this.olive, data.trees, data.lod === 0 || data.lod === STREET_LOD, leafTint(0)),
      this.scatterPlants(this.cypress, data.conifers, data.lod === 0 || data.lod === STREET_LOD, leafTint(7)),
      this.scatterHouses(this.shell, data.houses, houses, true, wallTint),
      this.scatterHouses(this.trim, data.houses, houses, false),
      this.scatterHouses(this.tiles, data.houses, roofed(ROOF.tiled), true),
      this.scatterHouses(this.dome, data.houses, roofed(ROOF.domed), true),
    ].filter((mesh) => mesh !== undefined);
  }

  private scatterPlants(geometry: THREE.BufferGeometry, plants: Float32Array, castShadow: boolean, tint: Tint) {
    return this.instances(geometry, this.foliage, plants.length / TREE_STRIDE, castShadow, tint, (i) => {
      const o = i * TREE_STRIDE;
      dummy.position.set(plants[o], plants[o + 1], plants[o + 2]);
      dummy.scale.setScalar(plants[o + 3]);
      dummy.rotation.y = plants[o + 4];
    });
  }

  private scatterHouses(
    geometry: THREE.BufferGeometry,
    houses: Float32Array,
    offsets: number[],
    castShadow: boolean,
    tint?: Tint,
  ) {
    return this.instances(geometry, this.plaster, offsets.length, castShadow, tint, (i) => {
      const o = offsets[i];
      dummy.position.set(houses[o], houses[o + 1], houses[o + 2]);
      dummy.scale.set(houses[o + 3], houses[o + 4], houses[o + 5]);
      dummy.rotation.y = houses[o + 6];
    });
  }

  private instances(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    count: number,
    castShadow: boolean,
    tint: Tint | undefined,
    place: (i: number) => void,
  ): THREE.InstancedMesh | undefined {
    if (count === 0) return undefined;
    const mesh = new THREE.InstancedMesh(geometry, material, count);
    for (let i = 0; i < count; i++) {
      place(i);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      if (tint) {
        tint(i, color);
        mesh.setColorAt(i, color);
      }
    }
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  }
}
