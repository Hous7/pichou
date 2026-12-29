import * as THREE from 'three';
import { HARDPOINTS } from '../aircraft/AircraftModel';
import type { FlightState } from '../aircraft/FlightModel';
import type { EffectsSystem } from './EffectsSystem';

const ROCKETS = 8;
const FLARES = 16;
const ROCKET_LIFE = 3.6;
const FLARE_LIFE = 2.6;

interface Projectile {
  active: boolean;
  age: number;
  position: THREE.Vector3;
  previous: THREE.Vector3;
  velocity: THREE.Vector3;
  mesh?: THREE.Mesh;
}

const createProjectile = (mesh?: THREE.Mesh): Projectile => ({
  active: false,
  age: 0,
  position: new THREE.Vector3(),
  previous: new THREE.Vector3(),
  velocity: new THREE.Vector3(),
  mesh,
});

/** Pooled rockets and flares. */
export class Ordnance {
  readonly group = new THREE.Group();
  private readonly rockets: Projectile[];
  private readonly flares = Array.from({ length: FLARES }, () => createProjectile());
  private side = 0;
  private readonly aim = new THREE.Vector3();

  constructor(
    private readonly effects: EffectsSystem,
    private readonly blocked: (p: THREE.Vector3) => boolean,
    private readonly onExplosion: (at: THREE.Vector3) => void,
  ) {
    const geometry = new THREE.CapsuleGeometry(0.12, 1.5, 4, 8).rotateX(Math.PI / 2);
    const material = new THREE.MeshStandardMaterial({ color: 0xcfcac0, metalness: 0.7, roughness: 0.35 });
    this.rockets = Array.from({ length: ROCKETS }, () => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.visible = false;
      this.group.add(mesh);
      return createProjectile(mesh);
    });
  }

  private launch(pool: Projectile[], state: FlightState, hardpoint: THREE.Vector3): Projectile {
    const free = pool.find((p) => !p.active) ?? pool.reduce((a, b) => (a.age > b.age ? a : b));
    free.active = true;
    free.age = 0;
    free.position.copy(hardpoint).applyQuaternion(state.quaternion).add(state.position);
    free.previous.copy(free.position);
    return free;
  }

  fireRocket(state: FlightState): void {
    this.side ^= 1;
    const r = this.launch(this.rockets, state, HARDPOINTS.rockets[this.side]);
    r.velocity.copy(state.forward).multiplyScalar(state.speed + 40);
    r.mesh!.visible = true;
  }

  dropFlares(state: FlightState): void {
    HARDPOINTS.flares.forEach((hardpoint, i) => {
      const f = this.launch(this.flares, state, hardpoint);
      const out = i === 0 ? -1 : 1;
      f.velocity
        .set(out * (20 + Math.random() * 9), 9 + Math.random() * 6, 0)
        .applyQuaternion(state.quaternion)
        .addScaledVector(state.forward, state.speed * 1.04);
    });
  }

  reset(): void {
    for (const p of [...this.rockets, ...this.flares]) {
      p.active = false;
      if (p.mesh) p.mesh.visible = false;
    }
  }

  update(dt: number): void {
    for (const r of this.rockets) {
      if (!r.active) continue;
      r.age += dt;
      const speed = Math.min(r.velocity.length() + 260 * dt, 420);
      r.velocity.setLength(speed);
      // Slight droop, so a rocket fired level still reaches the ground.
      r.velocity.y -= 16 * dt;
      r.previous.copy(r.position);
      r.position.addScaledVector(r.velocity, dt);
      this.effects.rocketTrail(r.previous, r.position, dt);
      r.mesh!.position.copy(r.position);
      r.mesh!.lookAt(this.aim.copy(r.position).add(r.velocity));

      if (r.age > ROCKET_LIFE || this.sweep(r)) {
        r.active = false;
        r.mesh!.visible = false;
        this.onExplosion(r.position);
      }
    }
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

  /** Checks along the step, because a rocket covers several metres per frame. */
  private sweep(r: Projectile): boolean {
    const steps = Math.ceil(r.previous.distanceTo(r.position) / 3);
    for (let i = 1; i <= steps; i++) {
      this.aim.lerpVectors(r.previous, r.position, i / steps);
      if (this.blocked(this.aim)) {
        r.position.copy(this.aim);
        return true;
      }
    }
    return false;
  }
}
