import * as THREE from 'three';
import { HARDPOINTS } from '../aircraft/AircraftModel';
import type { FlightModel } from '../aircraft/FlightModel';
import type { EffectsSystem } from '../effects/EffectsSystem';
import { Ordnance } from '../effects/Ordnance';
import { Cannon } from './Cannon';
import { Mission, WAVES, type MissionEvent, type Wave } from './Mission';
import { BOLT_SPEED, Raider, RAIDER_RADIUS, type RaiderWorld } from './Raiders';
import { leadPoint, LockOn, turnToward } from './targeting';

export const SHOT_SPEED = 900;
export const MISSILES = 6;
export const FLARES = 4;
const MISSILE_RELOAD = 4.5;
const FLARE_RELOAD = 7;
const FIRE_INTERVAL = 0.06;
const HEAT_PER_SHOT = 0.021;
const COOLING = 0.42;
/** Shots bend this far toward the lead point, in radians. */
const AIM_HELP = 0.07;
const CRAFT_RADIUS = 5;
const MAX_RAIDERS = Math.max(...WAVES.map((w) => w.hunters + w.strikers + Number(w.ace)));

export type Level = 'cadet' | 'veteran';
const LEVELS = {
  cadet: { bolt: 5, missile: 32, strike: 0.5 },
  veteran: { bolt: 10, missile: 48, strike: 1 },
};

export interface CombatEvents {
  mission: (e: MissionEvent) => void;
  kill: (raider: Raider, points: number) => void;
  /** The player's aircraft took damage. */
  hurt: () => void;
  destroyed: () => void;
  explode: (at: THREE.Vector3, scale: number) => void;
  sound: (name: 'cannon' | 'missile' | 'flares' | 'hit') => void;
}

export interface CombatWorld {
  flight: FlightModel;
  effects: EffectsSystem;
  ground: (x: number, z: number) => number;
  /** Buildings and terrain. */
  blocked: (p: THREE.Vector3) => boolean;
  city: THREE.Vector3;
  models: { raider: THREE.Object3D; missile: THREE.Mesh };
  random?: () => number;
}

interface Wreck {
  raider: Raider;
  mesh: THREE.Object3D;
  velocity: THREE.Vector3;
  age: number;
}

/** Everything that shoots or gets shot at. Runs without a renderer, so tests play whole missions. */
export class Combat {
  readonly group = new THREE.Group();
  readonly mission: Mission;
  readonly lock = new LockOn<Raider>();
  readonly ordnance: Ordnance;
  readonly raiders: Raider[] = [];
  readonly lead = new THREE.Vector3();
  level: Level = 'cadet';
  missiles = MISSILES;
  flares = FLARES;
  heat = 0;
  jammed = false;
  /** Seconds in which nothing hurts the player, after a respawn. */
  shield = 0;
  readonly player: { position: THREE.Vector3; velocity: THREE.Vector3; alive: boolean };
  private readonly cannon: Cannon;
  private readonly meshes: THREE.Object3D[];
  private readonly fleet = new Map<Raider, THREE.Object3D>();
  private readonly wrecks: Wreck[] = [];
  private readonly raiderWorld: RaiderWorld;
  private readonly random: () => number;
  private gunTimer = 0;
  private gunSide = 0;
  private missileTimer = 0;
  private flareTimer = 0;
  private readonly from = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  private readonly previous = new THREE.Vector3();

  constructor(private readonly world: CombatWorld, private readonly events: CombatEvents) {
    this.random = world.random ?? Math.random;
    this.player = { position: world.flight.position, velocity: new THREE.Vector3(), alive: true };
    this.mission = new Mission((e) => this.onMission(e));
    this.cannon = new Cannon({
      ground: world.ground,
      spark: (at) => world.effects.spark(at, 5),
      hit: (side, a, b, near) => {
        if (side === 'raider') {
          if (!this.player.alive || near(this.player.position, a, b) > CRAFT_RADIUS) return false;
          this.hurt(LEVELS[this.level].bolt);
          return true;
        }
        const r = this.raiders.find((q) => q.alive && near(q.position, a, b) < RAIDER_RADIUS * (q.ace ? 1.5 : 1.15));
        if (!r) return false;
        world.effects.spark(b, 7);
        if (r.hurt(13)) this.destroy(r);
        return true;
      },
    });
    this.ordnance = new Ordnance(world.models.missile, world.effects, world.blocked, (m, target) => {
      // A full blast on the player's own aircraft would fill the screen.
      events.explode(m.position, target === this.player ? 0.28 : 1);
      if (target === this.player) this.hurt(LEVELS[this.level].missile);
      else if (target instanceof Raider && target.hurt(100)) this.destroy(target);
    });
    this.meshes = Array.from({ length: MAX_RAIDERS }, () => {
      const mesh = world.models.raider.clone();
      mesh.visible = false;
      this.group.add(mesh);
      return mesh;
    });
    this.group.add(this.cannon.mesh, this.ordnance.group);
    this.raiderWorld = {
      player: this.player,
      city: world.city,
      ground: world.ground,
      shoot: (from, direction, r) => {
        this.from.copy(from).addScaledVector(r.direction, 7);
        this.cannon.fire('raider', this.from, this.velocity.copy(direction).multiplyScalar(BOLT_SPEED));
      },
      launchMissile: (r) => this.ordnance.fireFrom(r.position, r.velocity, this.player),
      strike: (_, amount) => this.mission.strike(amount * LEVELS[this.level].strike),
    };
  }

  get enemies(): number {
    return this.raiders.length;
  }

  start(level: Level): void {
    this.clear();
    this.level = level;
    this.mission.start();
  }

  stop(): void {
    this.mission.stop();
    this.clear();
  }

  clear(): void {
    for (const mesh of this.meshes) mesh.visible = false;
    this.raiders.length = this.wrecks.length = 0;
    this.fleet.clear();
    this.cannon.clear();
    this.ordnance.reset();
    this.lock.clear();
    this.rearm();
  }

  rearm(): void {
    this.missiles = MISSILES;
    this.flares = FLARES;
    this.heat = this.missileTimer = this.flareTimer = 0;
    this.jammed = false;
  }

  /** Player's trigger, held. */
  shoot(dt: number, trigger: boolean): void {
    this.gunTimer = Math.max(0, this.gunTimer - dt);
    if (trigger && !this.jammed && this.gunTimer === 0) {
      this.gunTimer = FIRE_INTERVAL;
      this.heat += HEAT_PER_SHOT;
      if (this.heat >= 1) this.jammed = true;
      const { flight } = this.world;
      this.gunSide ^= 1;
      this.from.copy(HARDPOINTS.guns[this.gunSide]).applyQuaternion(flight.quaternion).add(flight.position);
      this.velocity.copy(flight.forward);
      const t = this.lock.target;
      if (t) {
        this.aim.copy(this.lead).sub(this.from).normalize();
        if (this.aim.angleTo(flight.forward) < AIM_HELP * 2) turnToward(this.velocity, this.aim, AIM_HELP);
      }
      this.cannon.fire('player', this.from, this.velocity.multiplyScalar(SHOT_SPEED));
      this.events.sound('cannon');
    } else if (!trigger || this.jammed) {
      this.heat = Math.max(0, this.heat - COOLING * dt);
      if (this.heat < 0.25) this.jammed = false;
    }
  }

  launch(): boolean {
    if (this.missiles <= 0) return false;
    this.missiles--;
    this.ordnance.fire(this.world.flight, this.lock.progress >= 1 ? this.lock.target : undefined);
    this.events.sound('missile');
    return true;
  }

  dropFlares(): boolean {
    if (this.flares <= 0) return false;
    this.flares--;
    this.ordnance.dropFlares(this.world.flight);
    this.events.sound('flares');
    return true;
  }

  update(dt: number): void {
    const { flight, effects } = this.world;
    this.player.velocity.copy(flight.forward).multiplyScalar(flight.speed);
    this.shield = Math.max(0, this.shield - dt);
    this.missileTimer = this.missiles < MISSILES ? this.missileTimer + dt : 0;
    if (this.missileTimer >= MISSILE_RELOAD) {
      this.missileTimer = 0;
      this.missiles++;
    }
    this.flareTimer = this.flares < FLARES ? this.flareTimer + dt : 0;
    if (this.flareTimer >= FLARE_RELOAD) {
      this.flareTimer = 0;
      this.flares++;
    }

    for (const r of this.raiders) {
      this.previous.copy(r.position);
      r.update(dt, this.raiderWorld);
      const mesh = this.fleet.get(r)!;
      mesh.position.copy(r.position);
      mesh.quaternion.copy(r.quaternion);
      effects.raiderTrail(this.previous, r.position, dt, r.health < (r.ace ? 130 : 60));
      if (this.player.alive && this.shield === 0 && r.position.distanceTo(this.player.position) < RAIDER_RADIUS + 3) {
        r.hurt(1000);
        this.destroy(r);
        this.hurt(1000);
      }
    }
    // Kills leave the list between frames, so no loop skips a raider.
    for (let i = this.raiders.length - 1; i >= 0; i--) if (!this.raiders[i].alive) this.raiders.splice(i, 1);

    this.cannon.update(dt);
    this.ordnance.update(dt);
    this.fall(dt);
    this.lock.update(dt, flight.position, flight.forward, this.player.alive ? this.raiders : []);
    const t = this.lock.target;
    if (t) leadPoint(flight.position, t.position, t.velocity, SHOT_SPEED, this.lead);
    this.mission.update(dt, this.raiders.filter((r) => r.alive).length);
  }

  private hurt(amount: number): void {
    if (this.shield > 0 || !this.player.alive || !this.mission.running) return;
    this.events.sound('hit');
    if (this.mission.damage(amount)) this.events.destroyed();
    else this.events.hurt();
  }

  private destroy(r: Raider): void {
    const points = this.mission.kill(r.ace);
    this.events.explode(r.position, r.ace ? 2.2 : 1.2);
    this.wrecks.push({ raider: r, mesh: this.fleet.get(r)!, velocity: r.velocity.clone(), age: 0 });
    this.events.kill(r, points);
  }

  /** Shot raiders burn down to the ground. */
  private fall(dt: number): void {
    for (let i = this.wrecks.length - 1; i >= 0; i--) {
      const w = this.wrecks[i];
      w.age += dt;
      w.velocity.y -= 32 * dt;
      this.previous.copy(w.mesh.position);
      w.mesh.position.addScaledVector(w.velocity, dt);
      w.mesh.rotateZ(3.4 * dt);
      w.mesh.rotateX(-0.9 * dt);
      this.world.effects.raiderTrail(this.previous, w.mesh.position, dt, true);
      const grounded = this.world.blocked(w.mesh.position);
      if (!grounded && w.age < 7) continue;
      if (grounded) this.events.explode(w.mesh.position, 1.4);
      w.mesh.visible = false;
      this.fleet.delete(w.raider);
      this.wrecks.splice(i, 1);
    }
  }

  private onMission(e: MissionEvent): void {
    if (e.type === 'wave') this.launchWave(e.wave);
    if (e.type === 'brief') this.rearm();
    this.events.mission(e);
  }

  private launchWave(wave: Wave): void {
    // A new wave starts four seconds after the last kill: clear any wreck still falling.
    for (const w of this.wrecks) w.mesh.visible = false;
    this.wrecks.length = 0;
    this.fleet.clear();
    const { city, flight, ground } = this.world;
    const total = wave.hunters + wave.strikers + Number(wave.ace);
    // They come in from one side, spread over an arc, and never on top of the player.
    const away = Math.atan2(city.z - flight.position.z, city.x - flight.position.x);
    for (let i = 0; i < total; i++) {
      const ace = i === total - 1 && wave.ace;
      const role = i < wave.strikers ? 'striker' : 'hunter';
      const angle = away + (i - (total - 1) / 2) * 0.32 + (this.random() - 0.5) * 0.3;
      const range = 1500 + 350 * this.random();
      const at = new THREE.Vector3(city.x + Math.cos(angle) * range, 0, city.z + Math.sin(angle) * range);
      at.y = Math.max(ground(at.x, at.z) + 200, city.y + 160 + 60 * this.random());
      const r = new Raider(role, ace, at, city, this.random);
      r.hasMissile = wave.missiles && role === 'hunter';
      const mesh = this.meshes.find((m) => ![...this.fleet.values()].includes(m))!;
      mesh.visible = true;
      mesh.scale.setScalar(ace ? 1.55 : 1.1);
      this.fleet.set(r, mesh);
      this.raiders.push(r);
    }
  }
}
