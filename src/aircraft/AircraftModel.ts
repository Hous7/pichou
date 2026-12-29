import * as THREE from 'three';
import { damp, lerp } from '../core/math';
import { ThrusterFlame } from '../effects/ThrusterFlame';
import type { FlightState } from './FlightModel';
import { orientOutward, ringLoft, wingLoft, type WingStation } from './loft';
import { createAircraftMaterials, type AircraftMaterials } from './materials';

const ENGINE_X = 2.35;
const ENGINE_Y = -0.42;
const NOZZLE_Z = 4.05;

/** Points on the airframe that emit effects, in local space. Forward is -Z. */
export const HARDPOINTS = {
  nozzles: [new THREE.Vector3(-ENGINE_X, ENGINE_Y, NOZZLE_Z), new THREE.Vector3(ENGINE_X, ENGINE_Y, NOZZLE_Z)],
  wingtips: [new THREE.Vector3(-7.7, 0.52, 3.2), new THREE.Vector3(7.7, 0.52, 3.2)],
  rockets: [new THREE.Vector3(-4.3, -0.5, 0.2), new THREE.Vector3(4.3, -0.5, 0.2)],
  flares: [new THREE.Vector3(-0.5, -0.7, 4.4), new THREE.Vector3(0.5, -0.7, 4.4)],
} as const;

const mirror = (stations: WingStation[], side: number): WingStation[] => stations.map((s) => ({ ...s, x: s.x * side }));

/**
 * A mixed-power highland racer: nose propeller for cruise, twin jet pods for boost.
 * About 13 m long with a 15 m span.
 */
export class AircraftModel {
  readonly group = new THREE.Group();
  readonly flames: ThrusterFlame[] = [];
  private readonly propeller = new THREE.Group();
  private readonly fans: THREE.Object3D[] = [];
  private readonly ailerons: THREE.Object3D[] = [];
  private readonly elevators: THREE.Object3D[] = [];
  private rudder!: THREE.Object3D;
  private power = 0;

  constructor() {
    const m = createAircraftMaterials();
    this.buildFuselage(m);
    this.buildPropeller(m);
    this.buildWings(m);
    this.buildTail(m);
    for (const side of [-1, 1]) this.buildEngine(m, side);
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.userData.effect) return;
      const solid = o.material !== m.glass && o.material !== m.propBlur;
      o.castShadow = solid;
      o.receiveShadow = solid;
    });
  }

  private add(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
    // Anisotropic highlights need smooth tangents, or every facet shows.
    if (material instanceof THREE.MeshPhysicalMaterial && material.anisotropy > 0) geometry.computeTangents();
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }

  private buildFuselage(m: AircraftMaterials): void {
    this.add(
      this.group,
      orientOutward(
        ringLoft([
          { z: -5.55, rx: 0.44, ry: 0.44 },
          { z: -5.1, rx: 0.6, ry: 0.6 },
          { z: -4.2, rx: 0.78, ry: 0.78 },
          { z: -2.8, rx: 0.9, ry: 0.92, power: 2.2 },
          { z: -1.2, rx: 0.95, ry: 0.98, power: 2.3 },
          { z: 0.6, rx: 0.93, ry: 0.96, power: 2.3 },
          { z: 2.4, rx: 0.8, ry: 0.84, y: 0.05, power: 2.2 },
          { z: 4.2, rx: 0.56, ry: 0.62, y: 0.16 },
          { z: 5.8, rx: 0.3, ry: 0.38, y: 0.28 },
          { z: 6.9, rx: 0.08, ry: 0.12, y: 0.38 },
        ]),
      ),
      m.skin,
    );
    // Red cowl band and tail cone sit just proud of the skin.
    for (const rings of [
      [
        { z: -5.0, rx: 0.64, ry: 0.64 },
        { z: -4.55, rx: 0.745, ry: 0.745 },
        { z: -4.2, rx: 0.8, ry: 0.8 },
      ],
      [
        { z: 5.75, rx: 0.325, ry: 0.405, y: 0.278 },
        { z: 6.5, rx: 0.17, ry: 0.225, y: 0.345 },
        { z: 6.98, rx: 0.06, ry: 0.09, y: 0.385 },
      ],
    ]) {
      this.add(this.group, orientOutward(ringLoft(rings)), m.paint);
    }

    // Cockpit tub, seat and pilot, seen through the canopy.
    const tub = this.add(this.group, new THREE.BoxGeometry(0.95, 0.4, 2.3), m.dark);
    tub.position.set(0, 0.78, -1.15);
    const seat = this.add(this.group, new THREE.BoxGeometry(0.56, 0.75, 0.16), m.dark);
    seat.position.set(0, 1.18, -0.52);
    const helmet = this.add(this.group, new THREE.SphereGeometry(0.21, 16, 12), m.paint);
    helmet.position.set(0, 1.42, -0.86);
    const torso = this.add(this.group, new THREE.CapsuleGeometry(0.23, 0.3, 4, 10), m.dark);
    torso.position.set(0, 1.03, -0.84);

    this.add(
      this.group,
      orientOutward(
        ringLoft([
          { z: -2.85, rx: 0.12, ry: 0.06, y: 0.86 },
          { z: -2.35, rx: 0.46, ry: 0.4, y: 0.82 },
          { z: -1.6, rx: 0.61, ry: 0.76, y: 0.8 },
          { z: -0.8, rx: 0.64, ry: 0.88, y: 0.8 },
          { z: 0.1, rx: 0.56, ry: 0.72, y: 0.8 },
          { z: 1.1, rx: 0.36, ry: 0.4, y: 0.8 },
          { z: 1.9, rx: 0.1, ry: 0.1, y: 0.82 },
        ]),
      ),
      m.glass,
    );
    // Canopy frames.
    for (const [z, rx, ry] of [
      [-1.75, 0.6, 0.735],
      [-0.1, 0.585, 0.775],
    ]) {
      const hoop = this.add(this.group, new THREE.TorusGeometry(1, 0.035, 6, 28, Math.PI), m.skin);
      hoop.scale.set(rx, ry, 1);
      hoop.position.set(0, 0.8, z);
    }
  }

  private buildPropeller(m: AircraftMaterials): void {
    this.propeller.position.set(0, 0, -5.62);
    const spinner = this.add(
      this.propeller,
      new THREE.SphereGeometry(0.43, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(-Math.PI / 2).scale(1, 1, 1.9),
      m.paint,
    );
    spinner.position.z = 0.08;
    for (let i = 0; i < 4; i++) {
      const blade = this.add(
        this.propeller,
        orientOutward(
          wingLoft([
            { x: 0.3, y: 0, z: -0.1, chord: 0.2, thickness: 0.22 },
            { x: 0.9, y: 0, z: -0.17, chord: 0.34, thickness: 0.12 },
            { x: 1.5, y: 0, z: -0.15, chord: 0.3, thickness: 0.09 },
            { x: 1.86, y: 0, z: -0.06, chord: 0.14, thickness: 0.08 },
          ]),
        ),
        m.dark,
      );
      blade.rotation.set(0.6, 0, (i * Math.PI) / 2, 'ZXY');
    }
    const disc = this.add(this.propeller, new THREE.RingGeometry(0.42, 1.88, 40), m.propBlur);
    disc.position.z = -0.02;
    this.group.add(this.propeller);
  }

  private buildWings(m: AircraftMaterials): void {
    const stations: WingStation[] = [
      { x: 0.5, y: -0.3, z: -1.7, chord: 3.5, thickness: 0.13 },
      { x: 2.35, y: -0.18, z: -0.95, chord: 2.75, thickness: 0.12 },
      { x: 5.0, y: 0.08, z: 0.35, chord: 1.95, thickness: 0.105 },
      { x: 6.9, y: 0.27, z: 1.3, chord: 1.35, thickness: 0.09 },
    ];
    for (const side of [-1, 1]) {
      this.add(this.group, wingLoft(mirror(stations, side)), m.skin);
      // Painted outer panel that blends up into a winglet.
      this.add(
        this.group,
        wingLoft(
          mirror(
            [
              { x: 6.86, y: 0.266, z: 1.27, chord: 1.4, thickness: 0.095 },
              { x: 7.35, y: 0.33, z: 1.62, chord: 1.15, thickness: 0.09 },
              { x: 7.62, y: 0.56, z: 1.95, chord: 0.95, thickness: 0.08 },
              { x: 7.76, y: 1.12, z: 2.45, chord: 0.5, thickness: 0.07 },
            ],
            side,
          ),
        ),
        m.paint,
      );
      // Ailerons hinge at their leading edge.
      const aileron = this.surface(m.paint, [
        { x: 0, y: 0, z: 0, chord: 0.52, thickness: 0.16 },
        { x: 1.85 * side, y: 0.18, z: 0.36, chord: 0.42, thickness: 0.15 },
      ]);
      aileron.position.set(4.85 * side, 0.075, 2.02);
      this.ailerons.push(aileron);
      // Rocket rail.
      const rail = this.add(this.group, new THREE.CapsuleGeometry(0.11, 1.5, 4, 10).rotateX(Math.PI / 2), m.steel);
      rail.position.set(4.3 * side, -0.3, 0.75);
      const pylon = this.add(this.group, new THREE.BoxGeometry(0.07, 0.36, 0.8), m.skin);
      pylon.position.set(4.3 * side, -0.12, 0.95);
    }
  }

  private surface(material: THREE.Material, stations: WingStation[], vertical = false): THREE.Mesh {
    return this.add(this.group, wingLoft(stations, vertical), material);
  }

  private buildTail(m: AircraftMaterials): void {
    this.surface(
      m.paint,
      [
        { x: 0, y: 0.4, z: 3.6, chord: 2.7, thickness: 0.09 },
        { x: 0, y: 1.35, z: 4.65, chord: 1.75, thickness: 0.09 },
        { x: 0, y: 2.65, z: 5.6, chord: 1.05, thickness: 0.08 },
      ],
      true,
    );
    const rudder = this.surface(
      m.skin,
      [
        { x: 0, y: 0, z: 0, chord: 0.62, thickness: 0.15 },
        { x: 0, y: 1.7, z: 0.4, chord: 0.45, thickness: 0.14 },
      ],
      true,
    );
    rudder.position.set(0, 0.85, 6.18);
    this.rudder = rudder;

    for (const side of [-1, 1]) {
      this.surface(
        m.skin,
        mirror(
          [
            { x: 0.15, y: 0.42, z: 4.85, chord: 1.45, thickness: 0.09 },
            { x: 2.5, y: 0.55, z: 5.75, chord: 0.8, thickness: 0.08 },
          ],
          side,
        ),
      );
      const elevator = this.surface(m.paint, [
        { x: 0, y: 0, z: 0, chord: 0.45, thickness: 0.15 },
        { x: 2.0 * side, y: 0.11, z: 0.26, chord: 0.34, thickness: 0.14 },
      ]);
      elevator.position.set(0.45 * side, 0.437, 6.22);
      this.elevators.push(elevator);

      const roundel = this.add(this.group, new THREE.CircleGeometry(0.34, 28), m.roundel);
      roundel.position.set(0.078 * side, 1.28, 5.42);
      roundel.rotation.y = (side * Math.PI) / 2;
    }
  }

  private buildEngine(m: AircraftMaterials, side: number): void {
    const pod = new THREE.Group();
    pod.position.set(ENGINE_X * side, ENGINE_Y, 0);
    const profile = (points: [number, number][]) =>
      new THREE.LatheGeometry(points.map(([r, z]) => new THREE.Vector2(r, z)), 36).rotateX(Math.PI / 2);

    this.add(pod, profile([[0.5, -2.0], [0.6, -1.85], [0.67, -1.3], [0.69, -0.2], [0.65, 1.2], [0.56, 2.6], [0.5, 3.1]]), m.skin);
    this.add(pod, profile([[0.44, -1.5], [0.47, -1.9], [0.52, -2.04], [0.585, -1.96], [0.625, -1.78]]), m.steel);
    // Convergent nozzle with separate petals.
    this.add(pod, profile([[0.5, 3.05], [0.47, 3.5], [0.4, 4.0], [0.36, 4.0], [0.4, 3.4], [0.42, 2.7]]), m.steel);
    for (let i = 0; i < 14; i++) {
      const petal = this.add(pod, new THREE.BoxGeometry(0.13, 0.035, 0.95), m.steel);
      const a = (i / 14) * Math.PI * 2;
      petal.position.set(Math.cos(a) * 0.46, Math.sin(a) * 0.46, 3.55);
      petal.rotation.set(0.11, 0, a - Math.PI / 2, 'ZXY');
    }
    const duct = this.add(pod, new THREE.CircleGeometry(0.46, 28).rotateY(Math.PI), m.dark);
    duct.position.z = -1.42;

    const fan = new THREE.Group();
    fan.position.z = -1.55;
    this.add(fan, new THREE.ConeGeometry(0.14, 0.34, 16).rotateX(-Math.PI / 2), m.paint);
    for (let i = 0; i < 12; i++) {
      const blade = this.add(fan, new THREE.BoxGeometry(0.09, 0.34, 0.015), m.steel);
      const a = (i / 12) * Math.PI * 2;
      blade.position.set(-Math.sin(a) * 0.28, Math.cos(a) * 0.28, 0);
      blade.rotation.set(0, 0.7, a, 'ZYX');
    }
    pod.add(fan);
    this.fans.push(fan);

    const flame = new ThrusterFlame();
    flame.group.position.z = NOZZLE_Z - 0.35;
    pod.add(flame.group);
    this.flames.push(flame);
    this.group.add(pod);
  }

  update(state: FlightState, dt: number, time: number): void {
    this.group.position.copy(state.position);
    this.group.quaternion.copy(state.quaternion);
    this.power = damp(this.power, state.boosting ? 1 : 0, state.boosting ? 7 : 4, dt);

    this.propeller.rotation.z -= dt * (38 + state.speed * 0.12);
    for (const fan of this.fans) fan.rotation.z += dt * lerp(24, 55, this.power);
    for (const flame of this.flames) flame.update(this.power, time);

    const { roll, pitch } = state.controls;
    this.ailerons[0].rotation.x = roll * 0.35;
    this.ailerons[1].rotation.x = -roll * 0.35;
    for (const e of this.elevators) e.rotation.x = -pitch * 0.35;
    this.rudder.rotation.y = roll * 0.18;
  }
}
