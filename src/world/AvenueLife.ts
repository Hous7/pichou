import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../core/math';
import { AVENUE, terrainHeight } from './heightfield';

const CARS = 44;
const PALM_SPACING = 22;
/** Yellow taxis first, then the usual whites, greys and a red. */
export const TRAFFIC_PAINT = [0xf0b414, 0xf0b414, 0xf0b414, 0xf2f2ee, 0xf2f2ee, 0x8b9096, 0x1d2128, 0xa8231d, 0x1f7f83];

function colored(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  out.computeVertexNormals();
  const c = new THREE.Color(hex);
  const n = out.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  out.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return out;
}

export function palmGeometry(): THREE.BufferGeometry {
  const parts = [colored(new THREE.CylinderGeometry(0.32, 0.5, 7.5, 7).translate(0, 3.75, 0), 0x6d5138)];
  for (let i = 0; i < 13; i++) {
    const frond = new THREE.PlaneGeometry(0.75, 3.8, 1, 4);
    const p = frond.getAttribute('position');
    for (let v = 0; v < p.count; v++) {
      const t = (p.getY(v) + 1.9) / 3.8;
      p.setXYZ(v, p.getX(v) * (1 - 0.7 * t), 7.5 + 1.2 * t - 2.6 * t * t * (0.6 + (i % 3) * 0.35), t * 3.6);
    }
    parts.push(colored(frond.rotateY((i / 13) * Math.PI * 2), i % 2 ? 0x6f8a3a : 0x587030));
  }
  return mergeGeometries(parts);
}

export const trafficCarGeometry = (): THREE.BufferGeometry =>
  mergeGeometries([
    colored(new THREE.BoxGeometry(1.8, 0.75, 4.3).translate(0, 0.7, 0), 0xffffff),
    colored(new THREE.BoxGeometry(1.55, 0.62, 2.2).translate(0, 1.36, 0.15), 0x59626b),
    colored(new THREE.BoxGeometry(1.4, 0.06, 1.7).translate(0, 1.7, 0.15), 0xffffff),
    colored(new THREE.BoxGeometry(1.84, 0.5, 0.65).translate(0, 0.3, 1.35), 0x151515),
    colored(new THREE.BoxGeometry(1.84, 0.5, 0.65).translate(0, 0.3, -1.35), 0x151515),
  ]);

/** Palms down the median of the main avenue, and traffic driving both ways. */
export class AvenueLife {
  readonly group = new THREE.Group();
  private readonly cars: THREE.InstancedMesh;
  private readonly length = Math.hypot(AVENUE.bx - AVENUE.ax, AVENUE.bz - AVENUE.az);
  private readonly dirX = (AVENUE.bx - AVENUE.ax) / this.length;
  private readonly dirZ = (AVENUE.bz - AVENUE.az) / this.length;
  private readonly dummy = new THREE.Object3D();

  constructor() {
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide });
    const count = Math.floor(this.length / PALM_SPACING);
    const palms = new THREE.InstancedMesh(palmGeometry(), material, count);
    for (let i = 0; i < count; i++) {
      this.place((i + 0.5) * PALM_SPACING, 0);
      this.dummy.rotation.y = i * 2.1;
      this.dummy.scale.setScalar(1 + 0.35 * hash2(i, 61));
      this.dummy.updateMatrix();
      palms.setMatrixAt(i, this.dummy.matrix);
    }
    this.dummy.scale.setScalar(1);

    const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 });
    this.cars = new THREE.InstancedMesh(trafficCarGeometry(), paint, CARS);
    const color = new THREE.Color();
    for (let i = 0; i < CARS; i++) {
      this.cars.setColorAt(i, color.setHex(TRAFFIC_PAINT[Math.floor(hash2(i, 62) * TRAFFIC_PAINT.length)]));
    }
    for (const m of [palms, this.cars]) {
      m.castShadow = m.receiveShadow = true;
      this.group.add(m);
    }
    this.moveCars(0);
    this.cars.computeBoundingSphere();
    this.cars.boundingSphere!.radius += 60;
  }

  update(viewer: THREE.Vector3, time: number): void {
    this.group.visible = Math.hypot(viewer.x - AVENUE.ax, viewer.z - AVENUE.az) < 3500;
    if (this.group.visible) this.moveCars(time);
  }

  private moveCars(time: number): void {
    for (let i = 0; i < CARS; i++) {
      const way = i % 2 ? 1 : -1;
      const start = ((i + 0.6 * hash2(i, 63)) / CARS) * this.length;
      const along = (((start + way * time * (8 + (i % 2))) % this.length) + this.length) % this.length;
      this.place(along, way * 3.6);
      const ahead = terrainHeight(
        this.dummy.position.x + this.dirX * way * 3,
        this.dummy.position.z + this.dirZ * way * 3,
      );
      // Cars face local -Z.
      this.dummy.rotation.set(
        Math.atan2(ahead - this.dummy.position.y, 3),
        Math.atan2(-this.dirX * way, -this.dirZ * way),
        0,
        'YXZ',
      );
      this.dummy.position.y += 0.15;
      this.dummy.updateMatrix();
      this.cars.setMatrixAt(i, this.dummy.matrix);
    }
    this.cars.instanceMatrix.needsUpdate = true;
  }

  private place(along: number, side: number): void {
    const x = AVENUE.ax + this.dirX * along - this.dirZ * side;
    const z = AVENUE.az + this.dirZ * along + this.dirX * side;
    this.dummy.position.set(x, terrainHeight(x, z), z);
  }
}
