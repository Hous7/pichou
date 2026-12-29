import * as THREE from 'three';
import { HARDPOINTS } from '../aircraft/AircraftModel';
import type { FlightState } from '../aircraft/FlightModel';
import { turnToward, type Target } from '../combat/targeting';
import type { EffectsSystem } from './EffectsSystem';

const MISSILES = 12;
const FLARES = 16;
const FLARE_LIFE = 2.6;
const TOP_SPEED = { player: 430, raider: 265 };
const TURN_RATE = { player: 2.4, raider: 1.15 };
const LIFE = { player: 6, raider: 8 };
/** The warhead goes off within this distance. */
const FUSE = 9;

type Side = 'player' | 'raider';

interface Projectile {
  active: boolean;
  age: number;
  position: THREE.Vector3;
  previous: THREE.Vector3;
  velocity: THREE.Vector3;
}

export interface Missile extends Projectile {
  side: Side;
  mesh: THREE.Mesh;
  target?: Target;
}

const projectile = (): Projectile => ({
  active: false, age: 0, position: new THREE.Vector3(), previous: new THREE.Vector3(), velocity: new THREE.Vector3(),
});

/** Pooled homing missiles and flares. */
export class Ordnance {
  readonly group = new THREE.Group();
  readonly missiles: Missile[];
  private readonly flares = Array.from({ length: FLARES }, projectile);
  private side = 0;
  private readonly aim = new THREE.Vector3();
  private readonly heading = new THREE.Vector3();

  constructor(
    model: THREE.Mesh,
    private readonly effects: EffectsSystem,
    private readonly blocked: (p: THREE.Vector3) => boolean,
    private readonly onExplosion: (missile: Missile, hit?: Target) => void,
  ) {
    this.missiles = Array.from({ length: MISSILES }, () => {
      const mesh = model.clone();
      mesh.scale.setScalar(1.25);
      mesh.visible = false;
      this.group.add(mesh);
      return { ...projectile(), side: 'player' as Side, mesh };
    });
  }

  private free<T extends Projectile>(pool: T[]): T {
    const p = pool.find((q) => !q.active) ?? pool.reduce((a, b) => (a.age > b.age ? a : b));
    p.active = true;
    p.age = 0;
    return p;
  }

  private place(p: Projectile, state: FlightState, hardpoint: THREE.Vector3): void {
    p.position.copy(hardpoint).applyQuaternion(state.quaternion).add(state.position);
    p.previous.copy(p.position);
  }

  /** Without a target the missile flies straight. */
  fire(state: FlightState, target?: Target): void {
    this.side ^= 1;
    const m = this.free(this.missiles);
    this.place(m, state, HARDPOINTS.rockets[this.side]);
    m.side = 'player';
    m.target = target;
    m.velocity.copy(state.forward).multiplyScalar(state.speed + 40);
    m.mesh.visible = true;
  }

  fireFrom(position: THREE.Vector3, velocity: THREE.Vector3, target: Target): void {
    const m = this.free(this.missiles);
    m.position.copy(position).y -= 2;
    m.previous.copy(m.position);
    m.side = 'raider';
    m.target = target;
    m.velocity.copy(velocity).multiplyScalar(1.2);
    m.mesh.visible = true;
  }

  /** Nearest hostile missile that is still tracking the player. */
  threat(p: THREE.Vector3): Missile | undefined {
    let best: Missile | undefined;
    for (const m of this.missiles) {
      if (m.active && m.side === 'raider' && m.target && (!best || m.position.distanceTo(p) < best.position.distanceTo(p))) best = m;
    }
    return best;
  }

  /** Drops flares. Hostile missiles closer than 900 m lose the aircraft. */
  dropFlares(state: FlightState): void {
    HARDPOINTS.flares.forEach((hardpoint, i) => {
      const f = this.free(this.flares);
      this.place(f, state, hardpoint);
      const out = i === 0 ? -1 : 1;
      f.velocity
        .set(out * (20 + Math.random() * 9), 9 + Math.random() * 6, 0)
        .applyQuaternion(state.quaternion)
        .addScaledVector(state.forward, state.speed * 0.72);
    });
    for (const m of this.missiles) {
      if (m.active && m.side === 'raider' && m.position.distanceTo(state.position) < 900) m.target = undefined;
    }
  }

  reset(): void {
    for (const p of [...this.missiles, ...this.flares]) p.active = false;
    for (const m of this.missiles) m.mesh.visible = false;
  }

  update(dt: number): void {
    for (const m of this.missiles) if (m.active) this.fly(m, dt);
    for (const f of this.flares) {
      if (!f.active) continue;
      f.age += dt;
      f.velocity.multiplyScalar(Math.exp(-0.3 * dt));
      f.velocity.y -= 11 * dt;
      f.previous.copy(f.position);
      f.position.addScaledVector(f.velocity, dt);
      this.effects.flareTrail(f.previous, f.position, dt);
      if (f.age > FLARE_LIFE || this.blocked(f.position)) f.active = false;
    }
  }

  private fly(m: Missile, dt: number): void {
    m.age += dt;
    const speed = Math.min(m.velocity.length() + 260 * dt, TOP_SPEED[m.side]);
    this.heading.copy(m.velocity).normalize();
    if (m.target && !m.target.alive) m.target = undefined;
    // It drops clear before it steers.
    if (m.target && m.age > 0.25) {
      const time = m.position.distanceTo(m.target.position) / speed;
      this.aim.copy(m.target.velocity).multiplyScalar(Math.min(time, 1.5)).add(m.target.position).sub(m.position).normalize();
      turnToward(this.heading, this.aim, TURN_RATE[m.side] * dt);
    }
    m.velocity.copy(this.heading).multiplyScalar(speed);
    if (!m.target) m.velocity.y -= 16 * dt;
    m.previous.copy(m.position);
    m.position.addScaledVector(m.velocity, dt);
    this.effects.rocketTrail(m.previous, m.position, dt);
    m.mesh.position.copy(m.position);
    // The model's nose is on -Z and lookAt points +Z.
    m.mesh.lookAt(this.aim.copy(m.position).sub(m.velocity));

    const hit = this.sweep(m);
    if (hit || m.age > LIFE[m.side]) {
      m.active = false;
      m.mesh.visible = false;
      this.onExplosion(m, hit === true ? undefined : hit || undefined);
    }
  }

  /** Checks along the step, because a missile covers several metres per frame. */
  private sweep(m: Missile): Target | boolean {
    const steps = Math.ceil(m.previous.distanceTo(m.position) / 3);
    for (let i = 1; i <= steps; i++) {
      this.aim.lerpVectors(m.previous, m.position, i / steps);
      const near = m.target && this.aim.distanceTo(m.target.position) < FUSE;
      if (near || (i % 2 === 0 && this.blocked(this.aim))) {
        m.position.copy(this.aim);
        return near ? m.target! : true;
      }
    }
    return false;
  }
}
