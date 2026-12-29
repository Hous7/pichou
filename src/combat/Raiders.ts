import * as THREE from 'three';
import { clamp, damp } from '../core/math';
import { leadPoint, turnToward, type Target } from './targeting';

export type Role = 'hunter' | 'striker';

const TURN_RATE = 0.62;
const SPEED = { hunter: 118, striker: 96 };
/** Strikers circle the Kasbah at this range and shoot at it. */
const ORBIT = 430;
export const BOLT_SPEED = 430;
export const RAIDER_RADIUS = 6.5;

export interface RaiderWorld {
  player: { position: THREE.Vector3; velocity: THREE.Vector3; alive: boolean };
  city: THREE.Vector3;
  ground: (x: number, z: number) => number;
  /** A cannon bolt. */
  shoot: (from: THREE.Vector3, direction: THREE.Vector3, raider: Raider) => void;
  launchMissile: (raider: Raider) => void;
  /** Damage done to the city, in points. */
  strike: (raider: Raider, amount: number) => void;
}

export class Raider implements Target {
  readonly position = new THREE.Vector3();
  readonly velocity = new THREE.Vector3();
  readonly direction = new THREE.Vector3(0, 0, 1);
  readonly quaternion = new THREE.Quaternion();
  health = 100;
  alive = true;
  /** Seconds of evasive flying left. */
  evade = 0;
  hasMissile = false;
  private bank = 0;
  private burst = 0;
  private cooldown = 2;
  private missileTimer = 9;
  private breakaway = 0;
  private readonly wanted = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly jink = new THREE.Vector3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(readonly role: Role, readonly ace: boolean, at: THREE.Vector3, toward: THREE.Vector3, private readonly random: () => number = Math.random) {
    this.position.copy(at);
    this.direction.copy(toward).sub(at).setY(0).normalize();
    this.health = ace ? 260 : 100;
    this.cooldown = 1.5 + 2 * random();
    this.missileTimer = 6 + 6 * random();
    this.velocity.copy(this.direction).multiplyScalar(SPEED[role]);
  }

  hurt(amount: number): boolean {
    if (!this.alive) return false;
    this.health -= amount;
    if (this.evade <= 0) this.dodge(1.8);
    if (this.health <= 0) this.alive = false;
    return !this.alive;
  }

  private dodge(seconds: number): void {
    this.evade = seconds;
    const side = this.random() < 0.5 ? -1 : 1;
    this.jink.set(-this.direction.z * side, 0.5 * (this.random() - 0.3), this.direction.x * side);
  }

  update(dt: number, w: RaiderWorld): void {
    const { player } = w;
    const range = this.position.distanceTo(player.position);
    this.evade = Math.max(0, this.evade - dt);
    this.breakaway = Math.max(0, this.breakaway - dt);

    if (this.evade > 0) {
      this.wanted.copy(this.direction).addScaledVector(this.jink, 1.6).normalize();
    } else if (this.role === 'striker') {
      this.orbit(w.city);
    } else if (this.breakaway > 0) {
      this.wanted.copy(this.position).sub(player.position).setY(60).normalize();
    } else if (player.alive) {
      leadPoint(this.position, player.position, player.velocity, BOLT_SPEED, this.aim);
      this.wanted.copy(this.aim).sub(this.position).normalize();
      if (range < 170) this.breakaway = 3 + 2 * this.random();
    } else {
      this.orbit(w.city);
    }

    // Terrain comes first: look ahead and climb early.
    const ahead = w.ground(this.position.x + this.direction.x * 260, this.position.z + this.direction.z * 260);
    const floor = Math.max(ahead, w.ground(this.position.x, this.position.z)) + 90;
    const low = clamp((floor + 60 - this.position.y) / 120, 0, 1);
    if (low > 0) this.wanted.y = Math.max(this.wanted.y, low * 0.9);
    if (this.position.y > 1000) this.wanted.y = Math.min(this.wanted.y, -0.2);
    this.wanted.normalize();

    const before = Math.atan2(-this.direction.x, -this.direction.z);
    turnToward(this.direction, this.wanted, TURN_RATE * (this.ace ? 1.35 : 1) * (1 + low) * dt);
    const heading = Math.atan2(-this.direction.x, -this.direction.z);
    const yawRate = Math.atan2(Math.sin(heading - before), Math.cos(heading - before)) / Math.max(dt, 1e-4);
    this.bank = damp(this.bank, clamp(yawRate * 1.9, -1.2, 1.2), 3, dt);
    this.quaternion.setFromEuler(this.euler.set(Math.asin(clamp(this.direction.y, -1, 1)), heading, this.bank));
    this.velocity.copy(this.direction).multiplyScalar(SPEED[this.role] * (this.ace ? 1.2 : 1) * (this.evade > 0 ? 1.15 : 1));
    this.position.addScaledVector(this.velocity, dt);
    this.position.y = Math.max(this.position.y, w.ground(this.position.x, this.position.z) + 12);

    this.fight(dt, w, range);
  }

  private orbit(center: THREE.Vector3): void {
    const dx = this.position.x - center.x;
    const dz = this.position.z - center.z;
    const r = Math.hypot(dx, dz) || 1;
    // Blend a tangent with a pull toward the circle.
    const pull = clamp((r - ORBIT) / 260, -1, 1);
    this.wanted.set(-dz / r - (dx / r) * pull * 1.6, clamp((center.y + 150 - this.position.y) / 160, -0.5, 0.5), dx / r - (dz / r) * pull * 1.6).normalize();
  }

  private fight(dt: number, w: RaiderWorld, range: number): void {
    this.cooldown -= dt;
    if (this.role === 'striker') {
      const far = this.position.distanceTo(w.city);
      if (this.cooldown <= 0 && far < 800) {
        this.cooldown = 1.9 + 0.9 * this.random();
        this.aim.copy(w.city).sub(this.position).normalize();
        this.shoot(w, 0.05);
        w.strike(this, 1);
      }
      return;
    }
    if (!w.player.alive || this.evade > 0) return;
    leadPoint(this.position, w.player.position, w.player.velocity, BOLT_SPEED, this.aim).sub(this.position).normalize();
    const angle = this.aim.angleTo(this.direction);
    if (this.cooldown <= 0 && range < 850 && angle < 0.16) {
      this.shoot(w, 0.02);
      this.burst++;
      this.cooldown = this.burst % (this.ace ? 7 : 5) ? 0.14 : 2.1 + 1.3 * this.random();
    }
    this.missileTimer -= dt;
    if (this.hasMissile && this.missileTimer <= 0 && range > 450 && range < 1500 && angle < 0.5) {
      this.missileTimer = 13 + 8 * this.random();
      w.launchMissile(this);
    }
  }

  private shoot(w: RaiderWorld, spread: number): void {
    const s = () => (this.random() - 0.5) * 2 * spread;
    this.aim.x += s();
    this.aim.y += s();
    this.aim.z += s();
    w.shoot(this.position, this.aim.normalize(), this);
  }
}
