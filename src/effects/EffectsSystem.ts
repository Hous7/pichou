import * as THREE from 'three';
import { HARDPOINTS } from '../aircraft/AircraftModel';
import type { FlightState } from '../aircraft/FlightModel';
import { damp } from '../core/math';
import { ParticlePool } from './ParticlePool';

const rand = (a: number, b: number): number => a + Math.random() * (b - a);

function randomDirection(out: THREE.Vector3, upBias = 0): THREE.Vector3 {
  const y = rand(-1, 1);
  const a = rand(0, Math.PI * 2);
  const r = Math.sqrt(1 - y * y);
  return out.set(Math.cos(a) * r, y + upBias, Math.sin(a) * r).normalize();
}

/** Metres between puffs. Trails are spaced by distance, so they look the same at any frame rate. */
const VAPOUR_STEP = 1.8;
const BOOST_SMOKE_STEP = 2.6;
const EXHAUST_RATE = 70;

/** Owns every particle pool and turns game events into bursts and trails. */
export class EffectsSystem {
  readonly group = new THREE.Group();
  private readonly smoke = new ParticlePool('smoke', 5000);
  private readonly fire = new ParticlePool('fire', 1800);
  private readonly sparks = new ParticlePool('spark', 2200);
  /** Lives in aircraft space, so exhaust stays attached to the nozzles at speed. */
  private readonly exhaust = new ParticlePool('fire', 500);
  private readonly blast = new THREE.PointLight(0xff8a3c, 0, 420, 1.7);
  private readonly previousTips = HARDPOINTS.wingtips.map(() => new THREE.Vector3());
  private readonly previousNozzles = HARDPOINTS.nozzles.map(() => new THREE.Vector3());
  private hasPrevious = false;
  private boost = 0;
  private vapourDebt = 0;
  private smokeDebt = 0;
  private exhaustDebt = 0;

  private readonly p = new THREE.Vector3();
  private readonly q = new THREE.Vector3();
  private readonly v = new THREE.Vector3();

  constructor(aircraft: THREE.Object3D) {
    this.group.add(this.smoke.mesh, this.fire.mesh, this.sparks.mesh, this.blast);
    aircraft.add(this.exhaust.mesh);
  }

  /** Forget the last frame's emitter positions, e.g. after a respawn. */
  breakTrails(): void {
    this.hasPrevious = false;
  }

  clear(): void {
    for (const pool of [this.smoke, this.fire, this.sparks, this.exhaust]) pool.clear();
    this.blast.intensity = 0;
    this.breakTrails();
  }

  updateAircraft(state: FlightState, dt: number): void {
    this.boost = damp(this.boost, state.boosting ? 1 : 0, 5, dt);
    this.emitExhaust(dt);

    const step = state.speed * dt;
    const hard = Math.min(1, Math.abs(state.roll) / 1.1);
    this.vapourDebt += step / VAPOUR_STEP;
    this.smokeDebt += step / BOOST_SMOKE_STEP;
    const vapour = Math.floor(this.vapourDebt);
    const puffs = Math.floor(this.smokeDebt);
    this.vapourDebt -= vapour;
    this.smokeDebt -= puffs;

    HARDPOINTS.wingtips.forEach((tip, i) => {
      this.p.copy(tip).applyQuaternion(state.quaternion).add(state.position);
      const opacity = 0.16 + 0.3 * hard + 0.3 * this.boost;
      if (this.hasPrevious) {
        this.trail(this.previousTips[i], this.p, vapour, dt, (at, age) =>
          this.smoke.emit(
            {
              position: at,
              velocity: this.v.set(rand(-0.4, 0.4), rand(-0.3, 0.5), rand(-0.4, 0.4)),
              life: 2.6 + 2.6 * this.boost,
              size: [0.3, 1.9 + 2.2 * this.boost],
              from: [1.25, 0.98, 0.78, opacity],
              to: [0.9, 0.68, 0.6],
            },
            age,
          ),
        );
      }
      this.previousTips[i].copy(this.p);
    });

    HARDPOINTS.nozzles.forEach((nozzle, i) => {
      this.p.copy(nozzle).applyQuaternion(state.quaternion).add(state.position);
      if (this.hasPrevious && this.boost > 0.1) {
        this.trail(this.previousNozzles[i], this.p, puffs, dt, (at, age) =>
          this.smoke.emit(
            {
              position: at.addScaledVector(state.forward, -6),
              velocity: this.v.set(rand(-1.5, 1.5), rand(-0.8, 1.6), rand(-1.5, 1.5)),
              life: rand(2.2, 3.8),
              size: [0.45, rand(4, 6.5)],
              from: [1.15, 0.66, 0.42, 0.3 * this.boost],
              to: [0.5, 0.4, 0.42],
              drag: 0.6,
            },
            age,
          ),
        );
      }
      this.previousNozzles[i].copy(this.p);
    });
    this.hasPrevious = true;
  }

  private emitExhaust(dt: number): void {
    this.exhaustDebt += EXHAUST_RATE * dt * (0.55 + this.boost);
    while (this.exhaustDebt >= 1) {
      this.exhaustDebt--;
      for (const nozzle of HARDPOINTS.nozzles) {
        this.p.copy(nozzle);
        this.p.x += rand(-0.12, 0.12);
        this.p.y += rand(-0.12, 0.12);
        this.exhaust.emit(
          {
            position: this.p,
            velocity: this.v.set(rand(-0.5, 0.5), rand(-0.5, 0.5), rand(14, 20) + 22 * this.boost),
            life: rand(0.12, 0.2) + 0.1 * this.boost,
            size: [0.46, 0.2 + 0.5 * this.boost],
            from: [2.4, 1.0 + 0.3 * this.boost, 0.35 + 0.6 * this.boost, 0.34 + 0.3 * this.boost],
            to: [1.4, 0.22, 0.04],
          },
          rand(0, dt),
        );
      }
    }
  }

  /** Spreads `count` emissions evenly between two points and backdates them to match. */
  private trail(
    from: THREE.Vector3,
    to: THREE.Vector3,
    count: number,
    dt: number,
    emit: (at: THREE.Vector3, age: number) => void,
  ): void {
    for (let i = 0; i < count; i++) {
      const t = (i + Math.random()) / count;
      emit(this.q.lerpVectors(from, to, t), dt * (1 - t));
    }
  }

  rocketTrail(from: THREE.Vector3, to: THREE.Vector3, dt: number): void {
    const count = Math.max(1, Math.round(from.distanceTo(to) / 2.2));
    this.trail(from, to, count, dt, (at, age) => {
      this.fire.emit(
        {
          position: at,
          velocity: this.v.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)),
          life: rand(0.09, 0.17),
          size: [0.65, 0.2],
          from: [4.5, 2.2, 0.8, 0.9],
          to: [2.2, 0.4, 0.08],
        },
        age,
      );
      this.smoke.emit(
        {
          position: at,
          velocity: this.v.set(rand(-1.4, 1.4), rand(-0.8, 1.8), rand(-1.4, 1.4)),
          life: rand(2.4, 4.2),
          size: [0.45, rand(3.2, 5)],
          from: [1.35, 0.95, 0.7, 0.5],
          to: [0.62, 0.5, 0.5],
          drag: 0.7,
        },
        age,
      );
    });
  }

  /** Thin exhaust behind a raider, or fire and black smoke once it is damaged. */
  raiderTrail(from: THREE.Vector3, to: THREE.Vector3, dt: number, burning: boolean): void {
    const count = Math.floor(from.distanceTo(to) / (burning ? 2.4 : 4) + Math.random());
    this.trail(from, to, count, dt, (at, age) => {
      if (burning) {
        this.fire.emit(
          {
            position: at,
            velocity: this.v.set(rand(-2, 2), rand(-1, 2), rand(-2, 2)),
            life: rand(0.15, 0.35),
            size: [1.6, 0.5],
            from: [3.4, 1.3, 0.35, 0.8],
            to: [1.4, 0.2, 0.03],
          },
          age,
        );
      }
      this.smoke.emit(
        {
          position: at,
          velocity: this.v.set(rand(-1, 1), rand(-0.5, 1.5), rand(-1, 1)),
          life: burning ? rand(2, 3.6) : rand(1, 1.8),
          size: [0.6, burning ? rand(4, 7) : 1.8],
          from: burning ? [0.16, 0.11, 0.09, 0.6] : [0.75, 0.52, 0.46, 0.2],
          to: burning ? [0.26, 0.21, 0.21] : [0.7, 0.55, 0.52],
          drag: 0.6,
        },
        age,
      );
    });
  }

  spark(at: THREE.Vector3, count: number): void {
    for (let i = 0; i < count; i++) {
      randomDirection(this.v, 0.5).multiplyScalar(rand(10, 42));
      this.sparks.emit({
        position: at,
        velocity: this.v,
        life: rand(0.2, 0.55),
        size: [0.4, 0.1],
        from: [8, 4.4, 1.6, 1],
        to: [2.4, 0.6, 0.1],
        gravity: -20,
      });
    }
  }

  flareTrail(from: THREE.Vector3, to: THREE.Vector3, dt: number): void {
    const count = Math.max(1, Math.round(from.distanceTo(to) / 1.6));
    this.trail(from, to, count, dt, (at, age) => {
      this.fire.emit(
        {
          position: at,
          velocity: this.v.set(rand(-1, 1), rand(-1, 1), rand(-1, 1)),
          life: rand(0.12, 0.22),
          size: [1.0, 0.25],
          from: [7, 3.8, 2.2, 1],
          to: [3.5, 0.7, 0.2],
        },
        age,
      );
      if (Math.random() < 0.6) {
        this.smoke.emit(
          {
            position: at,
            velocity: this.v.set(rand(-0.6, 0.6), rand(0.4, 1.8), rand(-0.6, 0.6)),
            life: rand(2, 3.4),
            size: [0.35, 3],
            from: [1.5, 1.1, 0.85, 0.42],
            to: [0.7, 0.56, 0.54],
          },
          age,
        );
      }
    });
  }

  /** Fireball, sparks and smoke column. `scale` 1 is a rocket hit. */
  explode(at: THREE.Vector3, scale = 1): void {
    this.fire.emit({
      position: at,
      velocity: this.v.set(0, 0, 0),
      life: 0.16,
      size: [6 * scale, 14 * scale],
      from: [5, 3, 1.5, 0.8],
      to: [5, 1.6, 0.4],
    });
    for (let i = 0; i < 46; i++) {
      const speed = rand(10, 58) * scale;
      randomDirection(this.v, 0.35).multiplyScalar(speed);
      this.fire.emit({
        position: this.p.copy(at).addScaledVector(this.v, 0.02),
        velocity: this.v,
        life: rand(0.5, 1.35),
        size: [rand(1.6, 3.2) * scale, rand(5, 9.5) * scale],
        from: [2.6, 0.85, 0.16, 0.42],
        to: [0.9, 0.1, 0.01],
        drag: 2.6,
        gravity: 5,
      });
    }
    for (let i = 0; i < 130; i++) {
      randomDirection(this.v, 0.4).multiplyScalar(rand(30, 115) * scale);
      this.sparks.emit({
        position: at,
        velocity: this.v,
        life: rand(0.7, 2.1),
        size: [rand(0.3, 0.6) * scale, 0.12],
        from: [9, 4.2, 1.4, 1],
        to: [2.6, 0.5, 0.08],
        drag: 0.9,
        gravity: -22,
      });
    }
    for (let i = 0; i < 38; i++) {
      randomDirection(this.v, 0.5).multiplyScalar(rand(4, 20) * scale);
      this.smoke.emit({
        position: at,
        velocity: this.v,
        life: rand(2.6, 5.5),
        size: [rand(2, 4) * scale, rand(10, 18) * scale],
        from: [0.2, 0.11, 0.07, 0.8],
        to: [0.3, 0.24, 0.24],
        drag: 1.3,
        gravity: 1.6,
      });
    }
    this.blast.position.copy(at).y += 5 * scale;
    this.blast.intensity = 26000 * scale;
  }

  update(time: number, dt: number): void {
    this.blast.intensity *= Math.exp(-5.5 * dt);
    if (this.blast.intensity < 1) this.blast.intensity = 0;
    for (const pool of [this.smoke, this.fire, this.sparks, this.exhaust]) pool.update(time);
  }
}
