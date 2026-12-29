import { clamp, damp, wrapAngle } from '../core/math';
import { CAR, CAR_HALF_WIDTH, circuit, type CircuitPoint, type Projection } from './circuit';
import { kerbHeight } from './roadSurface';
import { Suspension } from './Suspension';

export interface DriverInput {
  throttle: number;
  brake: number;
  /** -1 left, +1 right. */
  steer: number;
  ers: boolean;
  drs: boolean;
}

export interface CarContext {
  /** Driving help, 0 to 1. Steers toward the racing line and, above 0.6, brakes for corners. */
  help: number;
  tractionControl: boolean;
  drsAllowed: boolean;
  /** 0..1 tow from a car ahead. */
  slipstream: number;
  /** Set for manual gears. Shifts are requested through `shift()`. */
  manual: boolean;
}

export interface Impact {
  /** Speed into the wall, m/s. */
  force: number;
  x: number;
  z: number;
  side: number;
}

const FRONT = 1.75;
const REAR = 1.75;
const WHEELBASE = FRONT + REAR;
/** Yaw inertia divided by mass. */
const INERTIA = 2.1;
const STIFFNESS = 11;
const SHAPE = 1.45;
/** Slip angle where the tyre peaks. */
const PEAK_SLIP = Math.tan(Math.PI / 2 / SHAPE) / STIFFNESS;
const CG_HEIGHT = 0.28;
const SUBSTEP = 1 / 240;

/** Speed in m/s where each gear runs out. */
const GEAR_TOP = [23, 33, 43, 54, 65, 76, 87, 99];
export const MAX_RPM = 12500;
const ERS_DRAIN = 1 / 26;
const ERS_CHARGE = 1 / 15;

const tyre = (slip: number): number => Math.sin(SHAPE * Math.atan(STIFFNESS * slip));

/** Slip angle an axle needs to carry `demand`, as a share of its grip. */
const slipFor = (demand: number): number =>
  (Math.sign(demand) * Math.tan(Math.asin(Math.min(0.97, Math.abs(demand))) / SHAPE)) / STIFFNESS;

/**
 * Steering angle that brings the car onto a point further along the lap: on the
 * racing line, or `lat` metres from the centre when given.
 */
export function pursuitSteer(car: CarPhysics, lat = NaN): number {
  const v = Math.max(car.forward, 1);
  const look = 7 + v * 0.30;
  circuit.at(car.place.s + look, track);
  circuit.place(car.place.s + look, Number.isNaN(lat) ? track.line : lat, pursuit);
  const dx = pursuit.x - car.x;
  const dz = pursuit.z - car.z;
  // Aim with the direction of travel, which differs from the nose while cornering.
  // Rotation already under way is added, because the wheels take time to answer.
  const travel = car.heading - Math.atan2(car.sideways, Math.max(car.forward, 5)) - car.yawRate * 0.2;
  const bend = (2 * Math.sin(wrapAngle(travel - Math.atan2(-dx, -dz)))) / Math.hypot(dx, dz);
  const force = (0.5 * v * v * bend) / (CAR.mu * (CAR.gravity + CAR.downforce * v * v));
  return Math.atan(WHEELBASE * bend) + slipFor(force / 0.49) - slipFor(force / 0.575);
}
const pursuit = { x: 0, y: 0, z: 0 };
const track = {} as CircuitPoint;

/**
 * Two-axle tyre model with load-dependent grip, a friction circle and
 * downforce. Mass is divided out, so every force is an acceleration.
 */
export class CarPhysics {
  x = 0;
  z = 0;
  y = 0;
  /** Yaw about +Y. Zero faces -Z and positive turns left. */
  heading = 0;
  /** Body-frame velocity: forward, and to the right. */
  forward = 0;
  sideways = 0;
  /** Yaw rate, positive to the right. */
  yawRate = 0;
  steerAngle = 0;
  /** Largest useful steering angle at the current speed. */
  lock = 0.42;
  gear = 1;
  rpm = 4000;
  battery = 1;
  drsOpen = false;
  ersActive = false;
  /** Smoothed pedals, for sound and visuals. */
  throttle = 0;
  brake = 0;
  /** 0..1 how far each axle is past its grip limit. */
  frontSlide = 0;
  rearSlide = 0;
  /** Smoothed accelerations in m/s^2, for body motion and the g meter. */
  gLong = 0;
  gLat = 0;
  onKerb = false;
  offLine = false;
  place: Projection = { s: 0, lat: 0, index: 0 };
  readonly impacts: Impact[] = [];
  readonly suspension = new Suspension();
  private steer = 0;
  private shiftTimer = 0;
  private carry = 0;

  get speed(): number {
    return Math.hypot(this.forward, this.sideways);
  }

  reset(s: number, lat: number): void {
    const p = circuit.at(s);
    circuit.place(s, lat, this);
    this.y = p.y;
    this.heading = p.heading;
    this.forward = this.sideways = this.yawRate = 0;
    this.steerAngle = this.steer = 0;
    this.gear = 1;
    this.rpm = 4000;
    this.gLong = this.gLat = 0;
    this.throttle = this.brake = 0;
    this.frontSlide = this.rearSlide = 0;
    this.drsOpen = this.ersActive = false;
    this.impacts.length = 0;
    this.suspension.reset();
    this.place = { s: circuit.wrapS(s), lat, index: circuit.indexAt(s) };
  }

  shift(direction: 1 | -1): void {
    const next = clamp(this.gear + direction, 1, GEAR_TOP.length);
    // Refuse a downshift that would over-rev.
    if (next > this.gear || (next < this.gear && this.forward < GEAR_TOP[next - 1] * 1.04)) {
      this.gear = next;
      this.shiftTimer = 0.05;
    }
  }

  update(dt: number, input: DriverInput, ctx: CarContext): void {
    this.impacts.length = 0;
    this.carry += Math.min(dt, 0.1);
    while (this.carry >= SUBSTEP) {
      this.carry -= SUBSTEP;
      this.step(SUBSTEP, input, ctx);
      const angle = wrapAngle(this.heading - circuit.heading[this.place.index]);
      this.suspension.update(SUBSTEP, { s: this.place.s, lat: this.place.lat, angle }, this.forward, this.gLong, this.gLat);
    }
  }

  private step(dt: number, input: DriverInput, ctx: CarContext): void {
    const v = Math.max(this.forward, 0);
    const point = circuit.at(this.place.s, track);
    const { slope, halfWidth, wallLeft, wallRight, line } = point;

    // --- Pedals and driving help ---
    let throttle = clamp(input.throttle, 0, 1);
    let brake = clamp(input.brake, 0, 1);
    if (ctx.help > 0.6 && v > 12) {
      const excess = v - this.cornerSpeedAhead(v);
      if (excess > 0) {
        throttle *= clamp(1 - excess * 0.4, 0, 1);
        brake = Math.max(brake, clamp(excess * 0.22, 0, 1));
      }
    }
    this.throttle = damp(this.throttle, throttle, 18, dt);
    this.brake = damp(this.brake, brake, 22, dt);

    // --- Steering. Full lock eases off with speed so keys stay usable. ---
    const rate = Math.abs(input.steer) > Math.abs(this.steer) ? 5.2 : 8;
    this.steer = damp(this.steer, clamp(input.steer, -1, 1), rate, dt);
    const load = CAR.gravity + CAR.downforce * v * v;
    const gripAngle = Math.atan((WHEELBASE * CAR.mu * load) / Math.max(v * v, 60));
    const lock = (this.lock = Math.min(0.42, gripAngle + PEAK_SLIP * 0.95));
    let target = this.steer * lock;
    if (ctx.help > 0 && v > 5) {
      const ideal = clamp(pursuitSteer(this, line * 0.9), -lock, lock);
      const yieldToDriver = 1 - 0.6 * Math.abs(this.steer);
      target = clamp(target + ideal * ctx.help * yieldToDriver, -lock, lock);
    }
    // Drivers catch slides by reflex. This adds part of that opposite lock.
    const drift = Math.atan2(this.sideways, Math.max(v, 6));
    const excess = Math.sign(drift) * Math.max(0, Math.abs(drift) - PEAK_SLIP * 0.8);
    target += clamp(excess, -0.35, 0.35) * 0.9;
    this.steerAngle += clamp(target - this.steerAngle, -3.6 * dt, 3.6 * dt);

    // --- Power and drag ---
    const wantsDrs = input.drs && ctx.drsAllowed && brake < 0.1 && v > 20;
    this.drsOpen = wantsDrs;
    this.ersActive = input.ers && this.battery > 0 && throttle > 0.5 && v > 15;
    this.battery = clamp(
      this.battery + (this.ersActive ? -ERS_DRAIN : ERS_CHARGE * this.brake * clamp(v / 30, 0, 1)) * dt,
      0,
      1,
    );
    this.updateGearbox(dt, ctx.manual);
    const drivePower = CAR.power + (this.ersActive ? CAR.ersPower : 0);
    const cut = this.shiftTimer > 0 ? 0.15 : 1;
    const limiter = this.rpm >= MAX_RPM ? 0 : 1;
    let push = throttle * cut * limiter * Math.min(drivePower / Math.max(v, 9), 24);
    if (brake > 0.3 && this.forward < 1.2 && throttle < 0.1) push = this.forward > -6 ? -4 : 0;

    const surface = Math.abs(this.place.lat) > halfWidth + 1.1 ? 0.82 : 1;
    this.offLine = surface < 1;
    this.onKerb = Math.max(kerbHeight(this.place.s, this.place.lat - 0.8), kerbHeight(this.place.s, this.place.lat + 0.8)) > 0.012;
    // Wheels that hop over kerbs and bumps grip less.
    const grip = CAR.mu * this.suspension.contact * surface * (this.drsOpen ? 0.93 : 1);
    const transfer = clamp((this.gLong * CG_HEIGHT) / WHEELBASE, -2.5, 2.5);
    const frontCap = grip * Math.max(1, load * 0.49 - transfer);
    const rearCap = grip * Math.max(1, load * 0.51 + transfer) * 1.13;

    // --- Tyres ---
    const roll = Math.max(v, 3);
    const slipFront = Math.atan2(this.sideways + FRONT * this.yawRate, roll) - this.steerAngle;
    const slipRear = Math.atan2(this.sideways - REAR * this.yawRate, roll);
    let sideFront = -frontCap * tyre(slipFront);
    let sideRear = -rearCap * tyre(slipRear);

    const moving = Math.sign(this.forward) * Math.min(1, Math.abs(this.forward) / 0.6);
    const braking = this.forward > 0.3 || push >= 0 ? brake * CAR.maxBrake * moving : 0;
    let longFront = -braking * 0.58;
    let longRear = push - braking * 0.42;
    [longFront, sideFront] = combine(longFront, sideFront, frontCap, true);
    [longRear, sideRear] = combine(longRear, sideRear, rearCap, ctx.tractionControl);
    this.frontSlide = clamp((Math.abs(slipFront) / PEAK_SLIP - 1.05) * 1.4, 0, 1) * Math.min(1, v / 8);
    this.rearSlide = clamp((Math.abs(slipRear) / PEAK_SLIP - 1.05) * 1.4, 0, 1) * Math.min(1, v / 8);
    if (!ctx.tractionControl && Math.abs(push) > rearCap) this.rearSlide = 1;

    const tow = 1 - 0.32 * ctx.slipstream;
    const air = CAR.drag * tow * (this.drsOpen ? 0.78 : 1) * v * v;
    const resist = air + CAR.rolling * moving + (surface < 1 ? 0.03 * v : 0);
    const cos = Math.cos(this.steerAngle);
    const sin = Math.sin(this.steerAngle);
    const ax = longFront * cos - sideFront * sin + longRear - resist - CAR.gravity * Math.sin(slope) * Math.min(1, v / 4);
    const ay = sideFront * cos + longFront * sin + sideRear;

    // --- Integrate in the body frame ---
    this.forward += (ax + this.sideways * this.yawRate) * dt;
    this.sideways += (ay - this.forward * this.yawRate) * dt;
    this.yawRate += ((FRONT * (sideFront * cos + longFront * sin) - REAR * sideRear) / INERTIA) * dt;
    if (v < 4) {
      // Slip angles lose meaning near standstill, so fall back to pure rolling.
      const k = 1 - Math.exp(-14 * dt * (1 - v / 4));
      const rolling = (this.forward * Math.tan(this.steerAngle)) / WHEELBASE;
      this.yawRate += (rolling - this.yawRate) * k;
      this.sideways += (rolling * REAR - this.sideways) * k;
      if (throttle < 0.02 && brake > 0 && Math.abs(this.forward) < 0.25 && push >= 0) this.forward = 0;
    }
    this.heading = wrapAngle(this.heading - this.yawRate * dt);
    this.gLong = damp(this.gLong, ax, 9, dt);
    this.gLat = damp(this.gLat, ay, 9, dt);

    const sh = Math.sin(this.heading);
    const ch = Math.cos(this.heading);
    this.x += (-sh * this.forward + ch * this.sideways) * dt;
    this.z += (-ch * this.forward - sh * this.sideways) * dt;

    this.place = circuit.project(this.x, this.z, this.place.index);
    this.hitWalls(wallLeft, wallRight);
    this.y = circuit.at(this.place.s, track).y;
  }

  /** Highest speed now that still allows braking for every corner ahead. */
  private cornerSpeedAhead(v: number): number {
    let limit = 200;
    const reach = 12 + v * 1.9;
    for (let d = 0; d < reach; d += 6) {
      const corner = circuit.speed[circuit.indexAt(this.place.s + d)] * 0.96;
      limit = Math.min(limit, Math.sqrt(corner * corner + 2 * 23 * d));
    }
    return limit;
  }

  private updateGearbox(dt: number, manual: boolean): void {
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    const v = Math.max(this.forward, 0);
    if (!manual && this.shiftTimer === 0) {
      if (this.gear < GEAR_TOP.length && v > GEAR_TOP[this.gear - 1] * 0.97) this.shift(1);
      else if (this.gear > 1 && v < GEAR_TOP[this.gear - 2] * 0.8) this.shift(-1);
    }
    const target = clamp((v / GEAR_TOP[this.gear - 1]) * MAX_RPM, 3800 + 2600 * this.throttle, MAX_RPM);
    this.rpm = damp(this.rpm, target, 26, dt);
    if (v >= GEAR_TOP[this.gear - 1]) this.rpm = MAX_RPM;
  }

  private hitWalls(left: number, right: number): void {
    const { index, lat } = this.place;
    // A car at an angle needs more room.
    const angle = wrapAngle(this.heading - circuit.heading[index]);
    const reach = CAR_HALF_WIDTH + Math.abs(Math.sin(angle)) * 1.7;
    const over = lat > 0 ? lat + reach - right : -lat + reach - left;
    if (over <= 0) return;
    const side = Math.sign(lat);
    // Unit vector pointing back to the road.
    const nx = side * circuit.tz[index];
    const nz = -side * circuit.tx[index];
    this.x += nx * over;
    this.z += nz * over;

    const sh = Math.sin(this.heading);
    const ch = Math.cos(this.heading);
    let vx = -sh * this.forward + ch * this.sideways;
    let vz = -ch * this.forward - sh * this.sideways;
    const into = -(vx * nx + vz * nz);
    if (into > 0) {
      vx += nx * into * 1.22;
      vz += nz * into * 1.22;
      // Scraping costs speed in proportion to how hard the car leans on the wall.
      const keep = Math.max(0.55, 1 - into * 0.022 - 0.0012);
      vx *= keep;
      vz *= keep;
      this.forward = -sh * vx - ch * vz;
      this.sideways = ch * vx - sh * vz;
      // The nose swings to follow the wall.
      const swing = clamp(into * 0.05, 0, 0.6);
      this.yawRate = this.yawRate * 0.6 + wrapAngle(angle) * swing * 6;
      if (into > 0.4) this.impacts.push({ force: into, x: this.x - nx * 0.9, z: this.z - nz * 0.9, side });
    }
    this.place = circuit.project(this.x, this.z, index);
  }

  /** Adds a world-space velocity change, e.g. from another car. */
  push(dvx: number, dvz: number, spin: number): void {
    const sh = Math.sin(this.heading);
    const ch = Math.cos(this.heading);
    this.forward += -sh * dvx - ch * dvz;
    this.sideways += ch * dvx - sh * dvz;
    this.yawRate += spin;
  }
}

/** Friction circle. With electronics the tyre is held at its peak, without them it locks or spins. */
function combine(long: number, side: number, cap: number, assisted: boolean): [number, number] {
  const demand = Math.abs(long) / cap;
  if (demand < 1) {
    const room = Math.sqrt(1 - demand * demand);
    if (!assisted || Math.abs(side) <= cap * room) return [long, side * Math.max(room, 0.12)];
    // Give cornering priority, then use what is left to brake or accelerate.
    const keepSide = Math.min(Math.abs(side), cap * 0.94);
    const spare = Math.sqrt(cap * cap - keepSide * keepSide);
    return [Math.sign(long) * Math.min(Math.abs(long), spare), Math.sign(side) * keepSide];
  }
  if (assisted) {
    const keepSide = Math.min(Math.abs(side), cap * 0.94);
    return [Math.sign(long) * Math.sqrt(cap * cap - keepSide * keepSide), Math.sign(side) * keepSide];
  }
  return [Math.sign(long) * cap * 0.82, side * 0.3];
}
