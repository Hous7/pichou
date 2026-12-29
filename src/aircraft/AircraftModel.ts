import * as THREE from 'three';
import { damp, lerp } from '../core/math';
import { ThrusterFlame } from '../effects/ThrusterFlame';
import type { FlightState } from './FlightModel';
import { crease, hullLoft, loft, orientOutward, ringLoft, wingLoft, type WingStation } from './loft';
import { createAircraftMaterials, type AircraftMaterials } from './materials';

const ENGINE_X = 0.98;
const ENGINE_Y = -0.12;
const NOZZLE_Z = 7.35;
/** Outward lean of the twin tails, radians. */
const TAIL_CANT = 0.47;

/** Points on the airframe that emit effects, in local space. Forward is -Z. */
export const HARDPOINTS = {
  nozzles: [new THREE.Vector3(-ENGINE_X, ENGINE_Y, NOZZLE_Z), new THREE.Vector3(ENGINE_X, ENGINE_Y, NOZZLE_Z)],
  wingtips: [new THREE.Vector3(-6.45, 0.02, 4.2), new THREE.Vector3(6.45, 0.02, 4.2)],
  // Rockets drop from the internal bay.
  rockets: [new THREE.Vector3(-0.6, -1.1, -0.4), new THREE.Vector3(0.6, -1.1, -0.4)],
  flares: [new THREE.Vector3(-1.4, -0.9, 5.2), new THREE.Vector3(1.4, -0.9, 5.2)],
} as const;

const mirror = (stations: WingStation[], side: number): WingStation[] => stations.map((s) => ({ ...s, x: s.x * side }));

/**
 * Twin-engine stealth fighter in the spirit of the fictional F-52. An original
 * design, about 16 m long with a 13 m span.
 */
export class AircraftModel {
  readonly group = new THREE.Group();
  private readonly flames: ThrusterFlame[] = [];
  private readonly ailerons: THREE.Object3D[] = [];
  private readonly stabilators: THREE.Object3D[] = [];
  private readonly rudders: THREE.Object3D[] = [];
  private power = 0;

  constructor() {
    const m = createAircraftMaterials();
    this.buildHull(m);
    this.buildCockpit(m);
    for (const side of [-1, 1]) {
      this.buildIntake(m, side);
      this.buildWing(m, side);
      this.buildTail(m, side);
      this.buildEngine(m, side);
    }
    this.group.traverse((o) => {
      if (!(o instanceof THREE.Mesh) || o.userData.effect) return;
      o.castShadow = o.receiveShadow = o.material !== m.glass;
    });
  }

  private add(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material): THREE.Mesh {
    // Anisotropic highlights need smooth tangents, or every facet shows.
    if (material instanceof THREE.MeshPhysicalMaterial && material.anisotropy > 0) geometry.computeTangents();
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }

  private buildHull(m: AircraftMaterials): void {
    this.add(
      this.group,
      hullLoft([
        { z: -8.7, chine: 0.03, chineY: -0.06, top: -0.03, bottom: -0.09, back: 0.01, belly: 0.01 },
        { z: -7.8, chine: 0.36, chineY: -0.04, top: 0.17, bottom: -0.24, back: 0.12, belly: 0.14 },
        { z: -6.6, chine: 0.7, chineY: 0, top: 0.4, bottom: -0.42, back: 0.25, belly: 0.32 },
        { z: -5.0, chine: 1.02, chineY: 0.05, top: 0.6, bottom: -0.6, back: 0.38, belly: 0.5 },
        { z: -3.2, chine: 1.28, chineY: 0.08, top: 0.72, bottom: -0.76, back: 0.46, belly: 0.72 },
        { z: -1.0, chine: 1.5, chineY: 0.08, top: 0.88, bottom: -0.86, back: 0.5, belly: 0.95 },
        { z: 1.6, chine: 1.55, chineY: 0.08, top: 0.82, bottom: -0.86, back: 0.6, belly: 1.0 },
        { z: 4.2, chine: 1.4, chineY: 0.05, top: 0.62, bottom: -0.76, back: 0.6, belly: 0.9 },
        { z: 6.2, chine: 0.7, chineY: 0, top: 0.34, bottom: -0.42, back: 0.3, belly: 0.4 },
        { z: 7.5, chine: 0.18, chineY: -0.03, top: 0.04, bottom: -0.1, back: 0.06, belly: 0.06 },
      ]),
      m.skin,
    );
    // Faceted sensor window under the nose.
    const sensor = this.add(this.group, new THREE.OctahedronGeometry(0.3).scale(0.9, 0.55, 1.7), m.glass);
    sensor.position.set(0, -0.43, -6.3);
    // Internal bay door seams.
    for (const x of [-0.72, 0, 0.72]) {
      const seam = this.add(this.group, new THREE.BoxGeometry(0.03, 0.02, 3.4), m.dark);
      seam.position.set(x, -0.865, 0.2);
    }
  }

  private buildCockpit(m: AircraftMaterials): void {
    const place = (geometry: THREE.BufferGeometry, material: THREE.Material, y: number, z: number) =>
      this.add(this.group, geometry, material).position.set(0, y, z);
    place(new THREE.BoxGeometry(0.72, 0.3, 2.1), m.dark, 0.6, -4.1);
    place(new THREE.BoxGeometry(0.5, 0.72, 0.16), m.dark, 0.92, -3.45);
    place(new THREE.CapsuleGeometry(0.21, 0.26, 4, 10), m.dark, 0.78, -3.78);
    place(new THREE.SphereGeometry(0.19, 16, 12), m.paint, 1.12, -3.8);
    this.add(
      this.group,
      orientOutward(
        ringLoft([
          { z: -6.15, rx: 0.08, ry: 0.05, y: 0.42 },
          { z: -5.5, rx: 0.36, ry: 0.35, y: 0.46 },
          { z: -4.7, rx: 0.49, ry: 0.68, y: 0.48 },
          { z: -3.8, rx: 0.52, ry: 0.86, y: 0.5 },
          { z: -2.8, rx: 0.47, ry: 0.7, y: 0.52 },
          { z: -1.8, rx: 0.34, ry: 0.4, y: 0.55 },
          { z: -1.0, rx: 0.14, ry: 0.24, y: 0.62 },
        ]),
      ),
      m.glass,
    );
    const hoop = this.add(this.group, new THREE.TorusGeometry(1, 0.04, 6, 28, Math.PI), m.skin);
    hoop.scale.set(0.5, 0.71, 1);
    hoop.position.set(0, 0.48, -4.6);
  }

  /** Raked, angular side intake that runs back as the engine housing. */
  private buildIntake(m: AircraftMaterials, side: number): void {
    const section = (z: number, outer: number, top: number, bottom: number, rake: number, inset = 0) => {
      const p = (x: number, y: number, dz: number) => new THREE.Vector3(x * side, y, z + dz * rake);
      return [
        p(0.75 + inset, top - inset, -0.55),
        p(outer - 0.28 - inset, top - 0.08 - inset, -0.4),
        p(outer - inset, 0.05, 0),
        p(outer - 0.42 - inset, bottom + inset, 0.55),
        p(0.75 + inset, bottom + inset, 0.45),
      ];
    };
    this.add(
      this.group,
      crease(
        orientOutward(
          loft(
            [
              section(-2.7, 2.02, 0.42, -0.84, 1),
              section(-1.2, 2.12, 0.5, -0.9, 0.3),
              section(1.6, 2.1, 0.52, -0.92, 0),
              section(4.6, 1.95, 0.48, -0.82, 0),
              section(6.45, 1.68, 0.42, -0.66, 0),
            ],
            { closed: true, caps: true },
          ),
        ),
      ),
      m.skin,
    );
    // The duct mouth sits just ahead of the front face and leaves a thin metal lip.
    this.add(
      this.group,
      orientOutward(
        loft([section(-2.72, 2.02, 0.42, -0.84, 1, 0.08), section(-2.6, 2.02, 0.42, -0.84, 1, 0.1)], {
          closed: true,
          caps: true,
        }),
      ),
      m.dark,
    );
  }

  private buildWing(m: AircraftMaterials, side: number): void {
    // Leading edge extension, blending the chine into the wing.
    this.add(
      this.group,
      wingLoft(
        mirror(
          [
            { x: 1.0, y: 0.1, z: -4.6, chord: 7, thickness: 0.02 },
            { x: 2.0, y: 0.08, z: -1.7, chord: 5.4, thickness: 0.035 },
          ],
          side,
        ),
      ),
      m.skin,
    );
    // Clipped diamond wing: swept leading edge, forward-swept trailing edge.
    this.add(
      this.group,
      wingLoft(
        mirror(
          [
            { x: 1.7, y: 0.08, z: -2.0, chord: 7.1, thickness: 0.048 },
            { x: 4.0, y: 0.05, z: 0.65, chord: 4.05, thickness: 0.045 },
            { x: 6.15, y: 0.02, z: 3.1, chord: 1.3, thickness: 0.045 },
            { x: 6.48, y: 0.02, z: 3.75, chord: 0.45, thickness: 0.04 },
          ],
          side,
        ),
      ),
      m.skin,
    );
    // Flaperon, hinged at its leading edge.
    const flaperon = this.add(
      this.group,
      wingLoft(
        mirror(
          [
            { x: 0, y: 0, z: 0, chord: 0.85, thickness: 0.09 },
            { x: 2.1, y: -0.02, z: -0.17, chord: 0.6, thickness: 0.09 },
          ],
          side,
        ),
      ),
      m.skin,
    );
    flaperon.position.set(3.4 * side, 0.055, 4.05);
    this.ailerons.push(flaperon);
  }

  private buildTail(m: AircraftMaterials, side: number): void {
    const fin = new THREE.Group();
    fin.position.set(1.6 * side, 0.3, 0);
    fin.rotation.z = -TAIL_CANT * side;
    this.group.add(fin);
    this.add(
      fin,
      wingLoft(
        [
          { x: 0, y: 0, z: 2.9, chord: 2.9, thickness: 0.05 },
          { x: 0, y: 2.15, z: 4.5, chord: 1.55, thickness: 0.05 },
        ],
        true,
      ),
      m.skin,
    );
    // Red tip panel.
    this.add(
      fin,
      wingLoft(
        [
          { x: 0, y: 2.13, z: 4.485, chord: 1.57, thickness: 0.055 },
          { x: 0, y: 2.7, z: 5.0, chord: 1.1, thickness: 0.05 },
        ],
        true,
      ),
      m.paint,
    );
    const rudder = this.add(
      fin,
      wingLoft(
        [
          { x: 0, y: 0, z: 0, chord: 0.8, thickness: 0.1 },
          { x: 0, y: 1.85, z: 0.33, chord: 0.55, thickness: 0.1 },
        ],
        true,
      ),
      m.skin,
    );
    rudder.position.set(0, 0.2, 5.55);
    this.rudders.push(rudder);
    for (const face of [-1, 1]) {
      const roundel = this.add(fin, new THREE.CircleGeometry(0.33, 28), m.roundel);
      roundel.position.set(0.062 * face, 1.2, 4.75);
      roundel.rotation.y = (face * Math.PI) / 2;
    }

    // All-moving horizontal tail.
    const stabilator = this.add(
      this.group,
      wingLoft(
        mirror(
          [
            { x: 0, y: 0, z: -1.15, chord: 2.75, thickness: 0.05 },
            { x: 2.55, y: 0, z: 0.75, chord: 1.15, thickness: 0.045 },
            { x: 2.8, y: 0, z: 1.2, chord: 0.45, thickness: 0.04 },
          ],
          side,
        ),
      ),
      m.skin,
    );
    stabilator.position.set(1.72 * side, -0.05, 6.1);
    this.stabilators.push(stabilator);
  }

  private buildEngine(m: AircraftMaterials, side: number): void {
    const engine = new THREE.Group();
    engine.position.set(ENGINE_X * side, ENGINE_Y, 0);
    const nozzle = [[0.62, 6.2], [0.64, 6.5], [0.58, 7.0], [0.5, 7.4], [0.46, 7.4], [0.5, 6.8], [0.52, 6.0]];
    this.add(
      engine,
      new THREE.LatheGeometry(nozzle.map(([r, z]) => new THREE.Vector2(r, z)), 36).rotateX(Math.PI / 2),
      m.steel,
    );
    // Serrated petals.
    const petals = 16;
    for (let i = 0; i < petals; i++) {
      const a = (i / petals) * Math.PI * 2;
      const petal = this.add(
        engine,
        new THREE.ConeGeometry(0.13, 1.15, 4).rotateX(Math.PI / 2).scale(1, 0.25, 1),
        m.steel,
      );
      petal.position.set(Math.cos(a) * 0.58, Math.sin(a) * 0.58, 7.02);
      petal.rotation.set(0.11, 0, a - Math.PI / 2, 'ZXY');
    }
    const turbine = this.add(engine, new THREE.CircleGeometry(0.52, 28), m.dark);
    turbine.position.z = 6.3;

    const flame = new ThrusterFlame();
    flame.group.position.z = NOZZLE_Z - 0.4;
    flame.group.scale.setScalar(1.3);
    engine.add(flame.group);
    this.flames.push(flame);
    this.group.add(engine);
  }

  update(state: FlightState, dt: number, time: number): void {
    this.group.position.copy(state.position);
    this.group.quaternion.copy(state.quaternion);
    this.power = damp(this.power, state.boosting ? 1 : 0, state.boosting ? 7 : 4, dt);
    for (const flame of this.flames) flame.update(this.power, time);

    // Index 0 is the left side. The tail also helps roll, as on real fighters.
    const { roll, pitch } = state.controls;
    [-1, 1].forEach((side, i) => {
      this.ailerons[i].rotation.x = -side * roll * 0.35;
      this.stabilators[i].rotation.x = lerp(-pitch * 0.3, -side * roll * 0.3, 0.3);
      this.rudders[i].rotation.y = roll * 0.22;
    });
  }
}
