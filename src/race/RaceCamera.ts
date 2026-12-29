import * as THREE from 'three';
import { clamp, damp, dampAngle, lerp } from '../core/math';
import { circuit, type CircuitPoint } from './circuit';

export const VIEWS = ['chase', 'far', 'pod', 'cockpit', 'nose'] as const;
export type View = (typeof VIEWS)[number];
export const VIEW_NAMES: Record<View, string> = { chase: 'Chase', far: 'Far chase', pod: 'Roof camera', cockpit: 'Cockpit', nose: 'Nose' };

export interface CameraTarget {
  x: number;
  y: number;
  z: number;
  heading: number;
  slope: number;
  speed: number;
  s: number;
  gLong: number;
  gLat: number;
  rumble: number;
}

/** Chase and onboard cameras, trackside television cameras, and the pre-race sweep. */
export class RaceCamera {
  readonly camera = new THREE.PerspectiveCamera(60, 1, 0.12, 9000);
  view: View = 'chase';
  lookBack = false;
  shakeEnabled = true;
  private yaw = 0;
  private distance = 6;
  private lift = 0;
  private fov = 60;
  private trauma = 0;
  private time = 0;
  private tvPost = -1;
  private readonly eye = new THREE.Vector3();
  private readonly aim = new THREE.Vector3();
  private readonly point = {} as CircuitPoint;

  cycle(): View {
    this.view = VIEWS[(VIEWS.indexOf(this.view) + 1) % VIEWS.length];
    return this.view;
  }

  shake(amount: number): void {
    if (this.shakeEnabled) this.trauma = Math.min(1, this.trauma + amount);
  }

  snap(t: CameraTarget): void {
    this.yaw = t.heading;
    this.distance = 6;
    this.trauma = 0;
    this.lift = t.y;
    this.tvPost = -1;
  }

  update(t: CameraTarget, dt: number): void {
    this.time += dt;
    const pace = clamp(t.speed / 90, 0, 1);
    // Wide screens keep the set angle. Tall ones pull back.
    const tall = clamp(1.3 / this.camera.aspect, 1, 1.7);
    if (this.view === 'chase' || this.view === 'far') {
      const far = this.view === 'far';
      this.yaw = dampAngle(this.yaw, t.heading, 9 - 2.5 * pace, dt);
      // The car surges away under power and closes up under braking.
      this.distance = damp(this.distance, (far ? 8.4 : 5.7) + clamp(t.gLong * 0.035, -0.9, 0.5), 4, dt);
      this.lift = damp(this.lift, t.y, 14, dt);
      const back = this.distance * tall;
      const yaw = this.yaw + (this.lookBack ? Math.PI : 0);
      const height = (far ? 2.9 : 1.75) * (0.6 + 0.4 * tall);
      this.eye.set(t.x + Math.sin(yaw) * back, this.lift + height - t.slope * back * (this.lookBack ? -1 : 1), t.z + Math.cos(yaw) * back);
      const lead = this.lookBack ? -6 : 7;
      this.aim.set(t.x - Math.sin(t.heading) * lead, t.y + 0.75 + t.slope * lead, t.z - Math.cos(t.heading) * lead);
      this.fov = damp(this.fov, lerp(54, 74, pace ** 1.4), 5, dt);
    } else {
      const [forward, up, fov, drop] = { pod: [-0.62, 1.22, 66, 0.1], cockpit: [-0.02, 0.86, 70, 0.045], nose: [2.0, 0.62, 74, 0.02] }[this.view];
      const way = this.lookBack ? -1 : 1;
      const f = this.lookBack ? -forward - 2.6 : forward;
      const cos = Math.cos(t.heading);
      const sin = Math.sin(t.heading);
      const sway = this.view === 'cockpit' ? clamp(-t.gLat * 0.0012, -0.04, 0.04) : 0;
      this.eye.set(t.x - sin * f + cos * sway, t.y + up + t.slope * f, t.z - cos * f - sin * sway);
      this.aim.set(this.eye.x - sin * way * 10, this.eye.y + (t.slope - drop) * 10 * way, this.eye.z - cos * way * 10);
      this.fov = damp(this.fov, fov + 8 * pace, 5, dt);
    }
    this.apply(dt, t, pace);
  }

  /** Trackside cameras that pan and zoom as the car goes by. */
  television(t: CameraTarget, dt: number): void {
    this.time += dt;
    const spacing = circuit.length / 20;
    const post = Math.floor(circuit.wrapS(t.s + 28) / spacing);
    if (post !== this.tvPost) {
      this.tvPost = post;
      const s = post * spacing + spacing * 0.55;
      const i = circuit.indexAt(s);
      const side = circuit.curvature[i] > 0 ? -1 : 1;
      const wall = side < 0 ? circuit.wallLeft[i] : circuit.wallRight[i];
      // Above the debris fence, or low against the wall where there is none.
      const high = post % 3 !== 1;
      circuit.place(s, side * (high ? wall + 0.5 : wall - 0.45), this.eye);
      this.eye.y += high ? 4.5 + (post % 2) : 1.35;
      this.aim.set(t.x, t.y + 0.5, t.z);
    }
    const k = 1 - Math.exp(-12 * dt);
    this.aim.x += (t.x - this.aim.x) * k;
    this.aim.y += (t.y + 0.5 - this.aim.y) * k;
    this.aim.z += (t.z - this.aim.z) * k;
    const d = this.eye.distanceTo(this.aim);
    this.fov = damp(this.fov, clamp((2 * Math.atan(5.2 / d) * 180) / Math.PI, 9, 64), 6, dt);
    this.camera.position.copy(this.eye);
    this.finish(0, 0);
  }

  /** Low sweep along the grid before the lights. `t01` runs 0 to 1. */
  sweep(s: number, t: CameraTarget, t01: number): void {
    const k = t01 * t01 * (3 - 2 * t01);
    circuit.at(s + lerp(42, -9, k), this.point);
    circuit.place(s + lerp(42, -9, k), lerp(-5.6, 0, k), this.eye);
    this.eye.y += lerp(1.1, 2.4, k);
    this.aim.set(t.x, t.y + 0.7, t.z);
    this.fov = lerp(34, 54, k);
    this.camera.position.copy(this.eye);
    this.finish(0, 0);
  }

  /** Slow turn around a standing car. */
  orbit(t: CameraTarget, angle: number): void {
    this.eye.set(t.x + Math.sin(angle) * 6.6, t.y + 1.5, t.z + Math.cos(angle) * 6.6);
    this.aim.set(t.x, t.y + 0.45, t.z);
    this.fov = 40;
    this.camera.position.copy(this.eye);
    this.finish(0, 0);
  }

  private apply(dt: number, t: CameraTarget, pace: number): void {
    this.trauma = Math.max(0, this.trauma - 1.5 * dt);
    const onboard = this.view !== 'chase' && this.view !== 'far';
    const buzz = this.shakeEnabled ? (onboard ? 0.0035 : 0.006) * pace ** 2 + 0.016 * t.rumble + 0.16 * this.trauma ** 2 : 0;
    const n = (f: number, p: number) => Math.sin(this.time * f + p) * 0.6 + Math.sin(this.time * f * 1.7 + p * 2.3) * 0.4;
    this.camera.position.copy(this.eye);
    this.camera.position.x += buzz * n(47, 0);
    this.camera.position.y += buzz * n(61, 2);
    this.camera.position.z += buzz * n(53, 4);
    this.finish(onboard ? clamp(-t.gLat * 0.0016, -0.06, 0.06) : clamp(-t.gLat * 0.0007, -0.03, 0.03), buzz * 0.12 * n(39, 1));
  }

  private finish(roll: number, jolt: number): void {
    this.camera.lookAt(this.aim);
    this.camera.rotateZ(roll + jolt);
    if (Math.abs(this.camera.fov - this.fov) > 0.01) {
      this.camera.fov = this.fov;
      this.camera.updateProjectionMatrix();
    }
    this.camera.updateMatrixWorld();
  }
}
