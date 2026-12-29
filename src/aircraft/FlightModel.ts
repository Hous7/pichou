import * as THREE from 'three';
import { clamp, damp, smoothstep, wrapAngle } from '../core/math';

export const CRUISE_SPEED = 88;
export const BOOST_SPEED = 205;
const MIN_SPEED = 55;
const MAX_SPEED = 235;
const MAX_BANK = 1.2;
const MAX_PITCH = 1.05;
/** World Y where the aircraft starts being eased back down. */
const CEILING = 1250;

export interface FlightInput {
  /** -1 nose down, +1 nose up. */
  pitch: number;
  /** -1 bank right, +1 bank left. */
  roll: number;
  boost: boolean;
}

export interface FlightState {
  readonly position: THREE.Vector3;
  readonly quaternion: THREE.Quaternion;
  readonly forward: THREE.Vector3;
  /** Yaw about +Y. Zero faces -Z and positive turns left. */
  heading: number;
  pitch: number;
  roll: number;
  /** Metres per second. */
  speed: number;
  boosting: boolean;
  /** Smoothed stick position, which drives the control surfaces. */
  controls: { pitch: number; roll: number };
}

/** Arcade flight: banking turns the aircraft, diving gains speed, letting go levels the wings. */
export class FlightModel implements FlightState {
  readonly position = new THREE.Vector3();
  readonly quaternion = new THREE.Quaternion();
  readonly forward = new THREE.Vector3(0, 0, -1);
  heading = 0;
  pitch = 0;
  roll = 0;
  speed = CRUISE_SPEED;
  boosting = false;
  readonly controls = { pitch: 0, roll: 0 };
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  reset(position: THREE.Vector3, heading: number): void {
    this.position.copy(position);
    this.heading = heading;
    this.pitch = this.roll = 0;
    this.speed = CRUISE_SPEED;
    this.boosting = false;
    this.controls.pitch = this.controls.roll = 0;
    this.orient();
  }

  /** 0 at cruise or below, 1 at full boost. */
  get speedFactor(): number {
    return clamp((this.speed - CRUISE_SPEED) / (BOOST_SPEED - CRUISE_SPEED), 0, 1);
  }

  update(input: FlightInput, dt: number): void {
    const c = this.controls;
    c.pitch = damp(c.pitch, input.pitch, 6, dt);
    c.roll = damp(c.roll, input.roll, 7, dt);

    this.roll = damp(this.roll, c.roll * MAX_BANK, Math.abs(c.roll) > 0.05 ? 2.6 : 1.7, dt);
    this.pitch += c.pitch * 0.95 * dt;
    if (Math.abs(input.pitch) < 0.05) this.pitch = damp(this.pitch, 0, 0.45, dt);
    const over = smoothstep(CEILING - 200, CEILING + 100, this.position.y);
    this.pitch = clamp(this.pitch, -MAX_PITCH, MAX_PITCH * (1 - over) - 0.25 * over);

    // Turns widen with speed, but less than real physics asks for.
    const agility = Math.pow(CRUISE_SPEED / this.speed, 0.45);
    this.heading = wrapAngle(this.heading + Math.sin(this.roll) * 0.78 * agility * dt);

    this.boosting = input.boost;
    const target = (input.boost ? BOOST_SPEED : CRUISE_SPEED) - Math.sin(this.pitch) * 38;
    this.speed = clamp(damp(this.speed, target, input.boost ? 1.15 : 0.7, dt), MIN_SPEED, MAX_SPEED);

    this.orient();
    this.position.addScaledVector(this.forward, this.speed * dt);
  }

  private orient(): void {
    this.euler.set(this.pitch, this.heading, this.roll);
    this.quaternion.setFromEuler(this.euler);
    this.forward.set(0, 0, -1).applyQuaternion(this.quaternion);
  }
}
