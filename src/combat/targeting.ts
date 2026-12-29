import * as THREE from 'three';

const d = new THREE.Vector3();

/** Where to aim so a shot at `shotSpeed` meets a target moving in a straight line. */
export function leadPoint(from: THREE.Vector3, target: THREE.Vector3, velocity: THREE.Vector3, shotSpeed: number, out: THREE.Vector3): THREE.Vector3 {
  // Solve |target + velocity * t - from| = shotSpeed * t for the first positive t.
  d.copy(target).sub(from);
  const a = velocity.lengthSq() - shotSpeed * shotSpeed;
  const b = 2 * d.dot(velocity);
  const c = d.lengthSq();
  const root = Math.sqrt(Math.max(0, b * b - 4 * a * c));
  const t = Math.abs(a) < 1e-6 ? c / Math.max(1e-6, -b) : (-b - root) / (2 * a);
  return out.copy(velocity).multiplyScalar(Math.max(0, t)).add(target);
}

/** Turns a unit direction toward another by at most `limit` radians. */
export function turnToward(direction: THREE.Vector3, wanted: THREE.Vector3, limit: number): void {
  const angle = direction.angleTo(wanted);
  if (angle <= limit) {
    direction.copy(wanted);
    return;
  }
  d.crossVectors(direction, wanted);
  // Opposite vectors have no unique turning plane: go round level.
  if (d.lengthSq() < 1e-8) d.set(0, 1, 0);
  direction.applyAxisAngle(d.normalize(), limit).normalize();
}

/** Closest distance between a point and the segment a..b. */
export function segmentDistance(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  d.copy(b).sub(a);
  const t = THREE.MathUtils.clamp(((p.x - a.x) * d.x + (p.y - a.y) * d.y + (p.z - a.z) * d.z) / Math.max(1e-9, d.lengthSq()), 0, 1);
  return Math.hypot(a.x + d.x * t - p.x, a.y + d.y * t - p.y, a.z + d.z * t - p.z);
}

export interface Target {
  readonly position: THREE.Vector3;
  readonly velocity: THREE.Vector3;
  readonly alive: boolean;
}

export const LOCK_RANGE = 1900;
export const LOCK_ANGLE = 0.34;
export const LOCK_TIME = 0.9;

/** Follows the target nearest the nose, and counts up to a missile lock. */
export class LockOn<T extends Target> {
  target?: T;
  /** 0..1. A missile homes only at 1. */
  progress = 0;

  update(dt: number, from: THREE.Vector3, forward: THREE.Vector3, targets: readonly T[]): void {
    const score = (t: T) => {
      const distance = t.position.distanceTo(from);
      const angle = d.copy(t.position).sub(from).angleTo(forward);
      return { distance, angle, value: angle + distance / 6000 };
    };
    let best: T | undefined;
    let low = Infinity;
    for (const t of targets) {
      if (!t.alive) continue;
      // The held target gets a head start, so the box does not flicker between two.
      const value = score(t).value - (t === this.target ? 0.12 : 0);
      if (value < low) {
        low = value;
        best = t;
      }
    }
    if (best !== this.target) this.progress = 0;
    this.target = best;
    const s = best && score(best);
    const inside = s && s.distance < LOCK_RANGE && s.angle < LOCK_ANGLE;
    this.progress = THREE.MathUtils.clamp(this.progress + (inside ? dt / LOCK_TIME : -dt * 2), 0, 1);
  }

  clear(): void {
    this.target = undefined;
    this.progress = 0;
  }
}
