import * as THREE from 'three';
import type { FlightState } from '../aircraft/FlightModel';
import { clamp, damp, dampAngle, lerp } from '../core/math';

export const CHASE = {
  /** Share of the aircraft's bank that the camera copies. */
  rollFollow: 0.5,
  fov: [56, 86],
  distance: [20, 25],
  height: [5.8, 4.6],
  /** Metres ahead of the nose the camera aims at, from cruise to boost. */
  lookAhead: [28, 85],
  minClearance: 5,
} as const;

/**
 * Trailing camera. It damps its own heading, pitch and roll instead of its
 * position, so the aircraft stays the same size on screen at any airspeed
 * while turns still swing with weight.
 */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(CHASE.fov[0], 1, 1, 14000);
  shakeEnabled = true;
  private heading = 0;
  private pitch = 0;
  private roll = 0;
  private speed = 0;
  private trauma = 0;
  private time = 0;
  private readonly target = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');

  constructor(private readonly groundHeight: (x: number, z: number) => number) {}

  /** Current camera roll in radians. */
  get bank(): number {
    return this.roll;
  }

  snap(state: FlightState): void {
    this.heading = state.heading;
    this.pitch = state.pitch;
    this.roll = state.roll * CHASE.rollFollow;
    this.speed = 0;
    this.trauma = 0;
    this.update(state, 0, 0);
  }

  /** Adds impact shake. Falls off with distance from the camera. */
  shake(amount: number, from: THREE.Vector3): void {
    const near = 1 / (1 + (this.camera.position.distanceTo(from) / 90) ** 2);
    this.trauma = Math.min(1, this.trauma + amount * near);
  }

  update(state: FlightState, speedFactor: number, dt: number): void {
    this.time += dt;
    this.heading = dampAngle(this.heading, state.heading, 3.4, dt);
    this.pitch = damp(this.pitch, state.pitch, 3.0, dt);
    this.roll = damp(this.roll, state.roll * CHASE.rollFollow, 4.2, dt);
    this.speed = damp(this.speed, speedFactor, 2.6, dt);
    const s = this.speed;

    const { camera } = this;
    this.euler.set(this.pitch * 0.85, this.heading, 0);
    this.offset.set(0, lerp(CHASE.height[0], CHASE.height[1], s), lerp(CHASE.distance[0], CHASE.distance[1], s));
    // Portrait screens see less to the sides, so back off until the wings fit.
    this.offset.multiplyScalar(clamp(1 / camera.aspect, 1, 1.8));
    camera.position.copy(state.position).add(this.offset.applyEuler(this.euler));
    const floor = this.groundHeight(camera.position.x, camera.position.z) + CHASE.minClearance;
    camera.position.y = Math.max(camera.position.y, floor);

    this.target
      .copy(state.position)
      .addScaledVector(state.forward, lerp(CHASE.lookAhead[0], CHASE.lookAhead[1], s));
    camera.up.set(0, 1, 0);
    camera.lookAt(this.target);
    camera.rotateZ(this.roll);

    this.trauma = Math.max(0, this.trauma - dt * 1.3);
    if (this.shakeEnabled) {
      const k = 0.045 * this.trauma ** 2 + 0.0022 * s;
      const t = this.time;
      camera.rotateX(k * Math.sin(t * 47) * Math.cos(t * 13));
      camera.rotateY(k * Math.sin(t * 41 + 1.7) * Math.cos(t * 17));
    }

    camera.fov = lerp(CHASE.fov[0], CHASE.fov[1], s * s * (3 - 2 * s));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}
