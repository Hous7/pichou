import * as THREE from 'three';
import { ParticlePool } from '../effects/ParticlePool';

const SKID_QUADS = 1600;

/** Tyre smoke, floor sparks, wall debris, skid marks and fireworks. */
export class RaceEffects {
  readonly group = new THREE.Group();
  private readonly smoke = new ParticlePool('smoke', 900);
  private readonly sparks = new ParticlePool('spark', 2400);
  private readonly p = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly skid: THREE.Mesh;
  private readonly skidPositions = new THREE.BufferAttribute(new Float32Array(SKID_QUADS * 18), 3);
  private readonly skidAlpha = new THREE.BufferAttribute(new Float32Array(SKID_QUADS * 6), 1);
  private skidCursor = 0;
  private readonly trails = new Map<string, { ax: number; az: number; bx: number; bz: number; y: number; alpha: number }>();

  constructor() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', this.skidPositions);
    g.setAttribute('alpha', this.skidAlpha);
    const m = new THREE.ShaderMaterial({
      vertexShader: 'attribute float alpha;\nvarying float vAlpha;\nvoid main() {\n  vAlpha = alpha;\n  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}',
      fragmentShader: 'varying float vAlpha;\nvoid main() {\n  gl_FragColor = vec4(vec3(0.012), vAlpha);\n}',
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      side: THREE.DoubleSide,
    });
    this.skid = new THREE.Mesh(g, m);
    this.skid.frustumCulled = false;
    this.group.add(this.skid, this.smoke.mesh, this.sparks.mesh);
  }

  /** Lays a rubber strip for one tyre. Call every step, with alpha 0 to lift off. */
  mark(id: string, x: number, y: number, z: number, heading: number, width: number, alpha: number): void {
    const last = this.trails.get(id);
    const cx = Math.cos(heading) * width * 0.5;
    const cz = -Math.sin(heading) * width * 0.5;
    const next = { ax: x - cx, az: z - cz, bx: x + cx, bz: z + cz, y: y + 0.012, alpha };
    if (alpha < 0.03) {
      this.trails.delete(id);
      return;
    }
    if (last) {
      if (Math.hypot(next.ax - last.ax, next.az - last.az) < 0.35) return;
      const o = this.skidCursor * 6;
      const put = (k: number, px: number, py: number, pz: number, a: number) => {
        this.skidPositions.setXYZ(o + k, px, py, pz);
        this.skidAlpha.setX(o + k, a);
      };
      put(0, last.ax, last.y, last.az, last.alpha);
      put(1, last.bx, last.y, last.bz, last.alpha);
      put(2, next.bx, next.y, next.bz, alpha);
      put(3, last.ax, last.y, last.az, last.alpha);
      put(4, next.bx, next.y, next.bz, alpha);
      put(5, next.ax, next.y, next.az, alpha);
      this.skidPositions.addUpdateRange(o * 3, 18);
      this.skidAlpha.addUpdateRange(o, 6);
      this.skidPositions.needsUpdate = this.skidAlpha.needsUpdate = true;
      this.skidCursor = (this.skidCursor + 1) % SKID_QUADS;
    }
    this.trails.set(id, next);
  }

  tyreSmoke(x: number, y: number, z: number, vx: number, vz: number, amount: number): void {
    this.p.set(x + (Math.random() - 0.5) * 0.3, y + 0.1, z + (Math.random() - 0.5) * 0.3);
    this.v.set(vx * 0.25 + (Math.random() - 0.5) * 1.5, 0.5 + Math.random(), vz * 0.25 + (Math.random() - 0.5) * 1.5);
    this.smoke.emit({
      position: this.p, velocity: this.v, life: 0.9 + Math.random() * 0.8, size: [0.25, 1.5 + amount],
      from: [0.62, 0.55, 0.5, 0.34 * amount], to: [0.7, 0.58, 0.48], drag: 1.6, gravity: 0.5,
    });
  }

  dust(x: number, y: number, z: number, vx: number, vz: number): void {
    this.p.set(x, y + 0.1, z);
    this.v.set(vx * 0.3 + (Math.random() - 0.5) * 2, 0.8, vz * 0.3 + (Math.random() - 0.5) * 2);
    this.smoke.emit({ position: this.p, velocity: this.v, life: 1.1, size: [0.3, 1.9], from: [0.55, 0.38, 0.24, 0.24], to: [0.6, 0.44, 0.3], drag: 1.5 });
  }

  /** Titanium sparks thrown from the floor or a wall. */
  spray(x: number, y: number, z: number, vx: number, vz: number, count: number, spread = 3): void {
    for (let i = 0; i < count; i++) {
      const r = () => Math.random() - 0.5;
      this.p.set(x + r() * 0.5, y + 0.05, z + r() * 0.5);
      this.v.set(vx * (0.45 + 0.35 * Math.random()) + r() * spread, 0.6 + Math.random() * spread * 0.9, vz * (0.45 + 0.35 * Math.random()) + r() * spread);
      this.sparks.emit({
        position: this.p, velocity: this.v, life: 0.25 + Math.random() * 0.55, size: [0.022, 0.008],
        from: [7, 3.4, 1.0, 1], to: [2.6, 0.5, 0.08], drag: 0.8, gravity: -9.8,
      });
    }
  }

  firework(x: number, y: number, z: number): void {
    const colors: [number, number, number][] = [[7, 0.7, 0.5], [7, 6, 5], [7, 2.6, 0.4], [1.2, 4, 6]];
    const c = colors[Math.floor(Math.random() * colors.length)];
    this.p.set(x, y, z);
    for (let i = 0; i < 90; i++) {
      this.v.randomDirection().multiplyScalar(17 + Math.random() * 6);
      this.sparks.emit({
        position: this.p, velocity: this.v, life: 1.3 + Math.random() * 0.8, size: [0.28, 0.05],
        from: [...c, 1], to: [c[0] * 0.3, c[1] * 0.2, c[2] * 0.2], drag: 1.7, gravity: -4,
      });
    }
  }

  update(time: number): void {
    this.smoke.update(time);
    this.sparks.update(time);
  }

  clear(): void {
    this.smoke.clear();
    this.sparks.clear();
    this.trails.clear();
    this.skidAlpha.array.fill(0);
    this.skidAlpha.clearUpdateRanges();
    this.skidAlpha.addUpdateRange(0, this.skidAlpha.array.length);
    this.skidAlpha.needsUpdate = true;
  }
}
