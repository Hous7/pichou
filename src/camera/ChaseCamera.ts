import * as THREE from 'three';
import type { FlightState } from '../aircraft/FlightModel';
import { clamp, damp, dampAngle, lerp } from '../core/math';

export const CHASE = {
  /** Share of the aircraft's bank that the camera copies. */
  rollFollow: 0.5,
  fov: [56, 86],
  distance: [25, 30],
  height: [7.4, 6],
  /** Metres ahead of the nose the camera aims at, from cruise to boost. */
  lookAhead: [28, 85],
  minClearance: 5,
} as const;

export type View = 'chase' | 'near' | 'nose' | 'orbit';
export const VIEWS: readonly View[] = ['chase', 'near', 'nose'];

/**
 * Trailing camera. It damps its own heading, pitch and roll instead of its
 * position, so the aircraft stays the same size on screen at any airspeed
 * while turns still swing with weight.
 */
export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(CHASE.fov[0], 1, 1, 14000);
  shakeEnabled = true;
  view: View = 'chase';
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
    this.offset.multiplyScalar(clamp(1 / camera.aspect, 1, 1.8) * (this.view === 'near' ? 0.66 : 1));
    if (this.view === 'orbit') {
      // Slow swing past the nose for the menu, on the sunlit side.
      const a = 2.75 + 0.55 * Math.sin(this.time * 0.16);
      this.euler.set(0, state.heading + a, 0);
      this.offset.set(0, 3.2 + 3 * Math.sin(this.time * 0.21), 25 * clamp(1.5 / camera.aspect, 1, 2));
    }
    camera.position.copy(state.position).add(this.offset.applyEuler(this.euler));
    const floor = this.groundHeight(camera.position.x, camera.position.z) + CHASE.minClearance;
    camera.position.y = Math.max(camera.position.y, floor);

    this.target
      .copy(state.position)
      .addScaledVector(state.forward, lerp(CHASE.lookAhead[0], CHASE.lookAhead[1], s));
    camera.up.set(0, 1, 0);
    if (this.view === 'nose') {
      camera.position.set(0, 0.5, -11.5).applyQuaternion(state.quaternion).add(state.position);
      camera.quaternion.copy(state.quaternion);
    } else if (this.view === 'orbit') {
      // On wide screens the aircraft sits right of the menu.
      const side = camera.aspect > 1.2 ? 7 : 0;
      camera.lookAt(state.position);
      camera.translateX(-side);
      // On tall screens it sits above the menu.
      if (camera.aspect < 0.8) camera.translateY(-9);
    } else {
      camera.lookAt(this.target);
      camera.rotateZ(this.roll);
    }

    this.trauma = Math.max(0, this.trauma - dt * 1.3);
    if (this.shakeEnabled) {
      const k = 0.045 * this.trauma ** 2 + 0.0022 * s;
      const t = this.time;
      camera.rotateX(k * Math.sin(t * 47) * Math.cos(t * 13));
      camera.rotateY(k * Math.sin(t * 41 + 1.7) * Math.cos(t * 17));
    }

    camera.fov = this.view === 'orbit' ? 46 : lerp(CHASE.fov[0], CHASE.fov[1], s * s * (3 - 2 * s));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }
}
