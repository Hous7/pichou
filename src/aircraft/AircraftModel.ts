import * as THREE from 'three';
import { damp, lerp } from '../core/math';
import { ThrusterFlame } from '../effects/ThrusterFlame';
import type { FlightState } from './FlightModel';

const ENGINE_X = 0.98;
const ENGINE_Y = -0.12;
const NOZZLE_Z = 7.45;
const SIDES = ['L', 'R'] as const;

/** Points on the airframe that emit effects, in local space. Forward is -Z. */
export const HARDPOINTS = {
  nozzles: [new THREE.Vector3(-ENGINE_X, ENGINE_Y, NOZZLE_Z), new THREE.Vector3(ENGINE_X, ENGINE_Y, NOZZLE_Z)],
  wingtips: [new THREE.Vector3(-6.48, 0.02, 4.3), new THREE.Vector3(6.48, 0.02, 4.3)],
  // Missiles drop from the internal bay.
  rockets: [new THREE.Vector3(-0.6, -1.1, -0.4), new THREE.Vector3(0.6, -1.1, -0.4)],
  flares: [new THREE.Vector3(-1.4, -0.9, 5.2), new THREE.Vector3(1.4, -0.9, 5.2)],
  guns: [new THREE.Vector3(-1.35, 0.42, -3.2), new THREE.Vector3(1.35, 0.42, -3.2)],
} as const;

/** A control surface that turns about its own hinge line. */
class Hinge {
  private readonly rest: THREE.Quaternion;
  private readonly turn = new THREE.Quaternion();

  constructor(private readonly part: THREE.Object3D, private readonly axis: THREE.Vector3) {
    this.rest = part.quaternion.clone();
  }

  set(angle: number): void {
    this.part.quaternion.copy(this.rest).multiply(this.turn.setFromAxisAngle(this.axis, angle));
  }
}

/** Twin-engine stealth fighter in the spirit of the fictional F-52, modelled in blender/build.py. */
export class AircraftModel {
  readonly group = new THREE.Group();
  private readonly flames: ThrusterFlame[] = [];
  private readonly flaperons: Hinge[];
  private readonly stabilators: Hinge[];
  private readonly rudders: Hinge[];
  private readonly nozzles: THREE.Object3D[];
  private power = 0;

  constructor(model: THREE.Group) {
    this.group.add(model);
    const part = (name: string) => {
      const found = model.getObjectByName(name);
      if (!found) throw new Error(`The jet model has no part named ${name}`);
      return found;
    };
    const pair = (name: string, axis: (side: number) => THREE.Vector3) =>
      SIDES.map((tag, i) => new Hinge(part(`${name}_${tag}`), axis(i ? 1 : -1).normalize()));
    // Hinge lines follow the sweep of each trailing edge.
    this.flaperons = pair('Flaperon', (s) => new THREE.Vector3(s, -0.02, -0.06).multiplyScalar(s));
    this.stabilators = pair('Stabilator', () => new THREE.Vector3(1, 0, 0));
    this.rudders = pair('Rudder', (s) => new THREE.Vector3(Math.sin(0.47) * s, Math.cos(0.47), 0.28));
    this.nozzles = SIDES.map((tag) => part(`Nozzle_${tag}`));
    for (const at of HARDPOINTS.nozzles) {
      const flame = new ThrusterFlame();
      flame.group.position.copy(at).z -= 0.5;
      flame.group.scale.setScalar(1.3);
      this.group.add(flame.group);
      this.flames.push(flame);
    }
  }

  update(state: FlightState, dt: number, time: number): void {
    this.group.position.copy(state.position);
    this.group.quaternion.copy(state.quaternion);
    this.power = damp(this.power, state.boosting ? 1 : 0, state.boosting ? 7 : 4, dt);
    for (const flame of this.flames) flame.update(this.power, time);
    // Petals open for the afterburner.
    const open = lerp(0.9, 1.08, this.power);
    for (const n of this.nozzles) n.scale.set(open, open, 1);

    // Index 0 is the left side. The tail also helps roll, as on real fighters.
    const { roll, pitch } = state.controls;
    [-1, 1].forEach((side, i) => {
      this.flaperons[i].set(-side * roll * 0.4 - pitch * 0.08);
      this.stabilators[i].set(lerp(-pitch * 0.34, -side * roll * 0.3, 0.3));
      this.rudders[i].set(roll * 0.26);
    });
  }
}
