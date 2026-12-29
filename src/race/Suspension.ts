import { clamp, damp } from '../core/math';
import { CAR } from './circuit';
import { roadHeight } from './roadSurface';

/** Wheel positions in the car: front left, front right, rear left, rear right. X right, Z back. */
export const CORNERS_OF_CAR = [
  { x: -0.8, z: -1.75 },
  { x: 0.8, z: -1.75 },
  { x: -0.76, z: 1.75 },
  { x: 0.76, z: 1.75 },
] as const;

// Everything is divided by the car's mass, as in CarPhysics.
const SPRING = 340;
const BUMP = 4.6;
const REBOUND = 6.4;
const ANTI_ROLL = 260;
const TYRE = 900;
/** Mass of one wheel, hub and brake as a share of the car. */
const UNSPRUNG = 0.03;
const PITCH_INERTIA = 1.15;
const ROLL_INERTIA = 0.26;
/** Lever arm of braking and cornering forces, metres. */
const LEVER = 0.46;
/** Travel before the bump rubbers, metres. */
const TRAVEL = 0.05;
const RUBBER = 2600;
/** Gap between the plank and flat ground with the car at rest. */
const CLEARANCE = 0.026;
const PLANK = [-1.12, 1.3];
const STEP = 1 / 480;

export interface RoadPlace {
  s: number;
  lat: number;
  /** Car heading relative to the road, positive to the left. */
  angle: number;
}

/**
 * Seven degrees of freedom: the body heaves, pitches and rolls on four
 * spring-dampers, and each wheel bounces on its tyre. Kerbs, bumps, downforce,
 * braking and cornering all go in as forces, and body motion comes out.
 */
export class Suspension {
  /** Body height against rest, metres. Pitch lifts the nose, roll lifts the right side, radians. */
  heave = 0;
  pitch = 0;
  roll = 0;
  /** Hub height of each wheel against rest. */
  readonly hub = [0, 0, 0, 0];
  /** Tyre load of each wheel as acceleration. The four add up to weight plus downforce at rest. */
  readonly load = [0, 0, 0, 0].map(() => CAR.gravity / 4);
  /** Grip left after bumps, near 1 on smooth road. */
  contact = 1;
  /** Plank clearance at its lower end, metres. Zero means it is scraping. */
  clearance = CLEARANCE;
  private heaveRate = 0;
  private pitchRate = 0;
  private rollRate = 0;
  private readonly hubRate = [0, 0, 0, 0];
  private readonly road = [0, 0, 0, 0];
  private mean: number = CAR.gravity;
  private carry = 0;

  reset(): void {
    this.heave = this.pitch = this.roll = this.heaveRate = this.pitchRate = this.rollRate = this.carry = 0;
    this.hub.fill(0);
    this.hubRate.fill(0);
    this.road.fill(0);
    this.load.fill(CAR.gravity / 4);
    this.mean = CAR.gravity;
    this.contact = 1;
    this.clearance = CLEARANCE;
  }

  /** Spring compression of one corner, metres. */
  travel(i: number): number {
    const c = CORNERS_OF_CAR[i];
    return this.hub[i] - (this.heave + c.x * this.roll - c.z * this.pitch);
  }

  update(dt: number, at: RoadPlace, speed: number, gLong: number, gLat: number): void {
    const cos = Math.cos(at.angle);
    const sin = Math.sin(at.angle);
    for (let i = 0; i < 4; i++) {
      const { x, z } = CORNERS_OF_CAR[i];
      this.road[i] = roadHeight(at.s - z * cos + x * sin, at.lat + z * sin + x * cos);
    }
    this.carry += Math.min(dt, 0.1);
    const press = CAR.downforce * speed * speed;
    while (this.carry >= STEP) {
      this.carry -= STEP;
      this.step(press, gLong, gLat);
    }
    const total = this.load[0] + this.load[1] + this.load[2] + this.load[3];
    this.mean = damp(this.mean, total, 5, dt);
    // Rubber answers over some rolling distance, so ordinary ripples average out and only real hops cost grip.
    // One figure for all four tyres keeps the car's balance steady.
    const answer = 1 - 0.35 * clamp(1 - total / Math.max(1, this.mean) - 0.3, 0, 0.6);
    this.contact = damp(this.contact, answer, 30, dt);
  }

  private step(press: number, gLong: number, gLat: number): void {
    let lift = -press;
    let nose = gLong * LEVER;
    let lean = gLat * LEVER - ANTI_ROLL * this.roll;
    for (let i = 0; i < 4; i++) {
      const { x, z } = CORNERS_OF_CAR[i];
      const squeeze = this.travel(i);
      const rate = this.hubRate[i] - (this.heaveRate + x * this.rollRate - z * this.pitchRate);
      const stop = Math.max(0, Math.abs(squeeze) - TRAVEL) * Math.sign(squeeze) * RUBBER;
      const force = SPRING * squeeze + (rate > 0 ? BUMP : REBOUND) * rate + stop;
      lift += force;
      nose -= z * force;
      lean += x * force;
      const rest = CAR.gravity / 4;
      // A tyre pushes but never pulls, so a wheel leaves the ground over a big enough bump.
      this.load[i] = Math.max(0, rest + TYRE * (this.road[i] - this.hub[i]));
      this.hubRate[i] += ((this.load[i] - rest - force) / UNSPRUNG) * STEP;
      this.hub[i] += this.hubRate[i] * STEP;
    }
    // The plank meets the road before the springs run out.
    this.clearance = CLEARANCE;
    for (const z of PLANK) {
      const under = z < 0 ? Math.max(this.road[0], this.road[1]) : Math.max(this.road[2], this.road[3]);
      const gap = CLEARANCE + this.heave - z * this.pitch - Math.min(under, 0.004);
      this.clearance = Math.min(this.clearance, gap);
      if (gap < 0) {
        lift -= gap * 6000;
        nose += z * gap * 6000;
      }
    }
    this.heaveRate += lift * STEP;
    this.pitchRate += (nose / PITCH_INERTIA) * STEP;
    this.rollRate += (lean / ROLL_INERTIA) * STEP;
    this.heave += this.heaveRate * STEP;
    this.pitch += this.pitchRate * STEP;
    this.roll += this.rollRate * STEP;
  }
}
