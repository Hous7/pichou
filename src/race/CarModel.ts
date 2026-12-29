import * as THREE from 'three';
import { clamp, damp } from '../core/math';
import { CORNERS_OF_CAR, type Suspension } from './Suspension';

export const TYRE_RADIUS = 0.36;

export interface CarPose {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Road gradient along the car, radians. */
  slope: number;
  speed: number;
  steer: number;
  brake: number;
  gLat: number;
  drs: boolean;
}

/**
 * The rig of one car. The group follows the road. The body hangs in it on the
 * suspension, the hubs steer and bounce, and the wheels spin in the hubs.
 * CarGrid draws the meshes that belong to these joints.
 */
export class CarModel {
  readonly group = new THREE.Group();
  readonly body = new THREE.Group();
  readonly helmet = new THREE.Group();
  readonly flap = new THREE.Group();
  /** Front left, front right, rear left, rear right. */
  readonly wheels = CORNERS_OF_CAR.map(() => ({ hub: new THREE.Group(), spin: new THREE.Group() }));
  /** Hidden for the cockpit camera, together with the driver. */
  headVisible = true;
  speed = 0;
  /** Brake disc glow, 0..1, and rear light brightness. */
  heat = 0;
  tail = 0;
  private open = 0;
  private time: number;

  constructor(readonly index: number) {
    this.time = index * 0.9;
    this.helmet.position.set(0, 0.72, -0.02);
    this.flap.position.set(0, 0.885, 2.46);
    this.body.add(this.helmet, this.flap);
    this.group.add(this.body);
    for (const w of this.wheels) {
      w.hub.rotation.order = 'YXZ';
      w.hub.add(w.spin);
      this.group.add(w.hub);
    }
  }

  update(pose: CarPose, springs: Suspension, dt: number): void {
    this.time += dt;
    this.speed = pose.speed;
    this.group.position.set(pose.x, pose.y, pose.z);
    this.group.rotation.set(pose.slope, pose.heading, 0, 'YXZ');
    this.body.position.y = springs.heave;
    this.body.rotation.set(springs.pitch, 0, springs.roll);
    this.helmet.rotation.set(0, 0, clamp(pose.gLat * 0.004, -0.16, 0.16));
    this.helmet.position.x = clamp(-pose.gLat * 0.0008, -0.025, 0.025);

    this.open = damp(this.open, pose.drs ? 1 : 0, 16, dt);
    this.flap.rotation.x = -0.62 + 0.6 * this.open;
    const turn = (pose.speed * dt) / TYRE_RADIUS;
    this.wheels.forEach(({ hub, spin }, i) => {
      const { x, z } = CORNERS_OF_CAR[i];
      hub.position.set(x, TYRE_RADIUS + springs.hub[i], z);
      // Short upper arms lean the top of the wheel in as the spring closes.
      const camber = -0.035 - springs.travel(i) * 1.1;
      hub.rotation.set(0, i < 2 ? -pose.steer : 0, Math.sign(x) * -camber);
      spin.rotation.x -= turn;
    });
    this.tail = pose.brake > 0.1 ? 7 : 0.4 + 1.6 * Math.max(0, Math.sin(this.time * 22));
    this.heat = damp(this.heat, pose.brake * Math.min(1, pose.speed / 25), pose.brake > 0.2 ? 2.4 : 1, dt);
  }
}
