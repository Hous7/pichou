import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { markGlowing } from '../effects/glow';
import {
  carbonMaterial, carUniforms, decalMaterial, faceMaterial, helmetMaterial, lampMaterial, MAX_CARS, paintMaterial, setLivery, shadeMaterial, stickerSheet, tyreMaterial, visorMaterial,
} from './carMaterials';
import { CarModel, TYRE_RADIUS } from './CarModel';
import type { Team } from './Rivals';
import { CORNERS_OF_CAR } from './Suspension';

/** Metres at which a car swaps to its light mesh. */
const NEAR = 34;
const FAR = 900;
const ARMS = 6;
/** Exposure of one frame, seconds. */
export const SHUTTER = 1 / 70;

/** Meshes made by blender/car.py, in the car's own frame. */
export interface CarParts {
  meshes: Map<string, THREE.Mesh>;
  /** Suspension pick-up points of the left side: on the body, and on the upright. */
  inner: { F: THREE.Vector3[]; R: THREE.Vector3[] };
  outer: { F: THREE.Vector3[]; R: THREE.Vector3[] };
}

export async function loadCar(): Promise<CarParts> {
  const { carData } = await import('./carData');
  const loader = new GLTFLoader();
  // Textures load as <img>. The default fetches blob: URLs, which strict page policies block.
  loader.register((parser) => {
    parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
    return { name: 'KEF_image_textures' };
  });
  const { scene } = await loader.parseAsync(carData(), '');
  const parts: CarParts = { meshes: new Map(), inner: { F: [], R: [] }, outer: { F: [], R: [] } };
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      // The livery and the carbon weave need the place on the car, also for parts that move.
      const at = o.geometry.getAttribute('position').clone() as THREE.BufferAttribute;
      at.applyMatrix4(new THREE.Matrix4().makeTranslation(o.position));
      o.geometry.setAttribute('aBody', at);
      parts.meshes.set(o.name, o);
    }
    const pin = /^(In|Out)_([FR])(\d)$/.exec(o.name);
    if (pin) parts[pin[1] === 'In' ? 'inner' : 'outer'][pin[2] as 'F' | 'R'][+pin[3]] = o.position.clone();
  });
  return parts;
}

/** Mirror image for the right side, with its faces turned the right way out again. */
function mirrored(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = source.clone().scale(-1, 1, 1);
  const index = g.getIndex()!;
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    index.setX(i, index.getX(i + 1));
    index.setX(i + 1, a);
  }
  return g;
}

/** One part, drawn for every car at once. */
class Batch {
  readonly mesh: THREE.InstancedMesh;
  private readonly car: THREE.InstancedBufferAttribute;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, perCar: number, shadow: boolean) {
    // Attributes are shared, but each batch has its own list of cars.
    const g = new THREE.BufferGeometry();
    for (const [name, a] of Object.entries(geometry.attributes)) g.setAttribute(name, a);
    g.setIndex(geometry.getIndex());
    this.car = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARS * perCar), 1);
    this.car.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aCar', this.car);
    this.mesh = new THREE.InstancedMesh(g, material, MAX_CARS * perCar);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = shadow;
    this.mesh.count = 0;
  }

  add(matrix: THREE.Matrix4, car: number): void {
    this.car.setX(this.mesh.count, car);
    this.mesh.setMatrixAt(this.mesh.count++, matrix);
  }

  finish(): void {
    this.mesh.visible = this.mesh.count > 0;
    this.mesh.instanceMatrix.needsUpdate = this.car.needsUpdate = true;
  }
}

type Set2 = [near: Batch, far: Batch];

/**
 * Draws the whole field with GPU instancing: ten cars, forty wheels and 240
 * suspension arms in about 25 draw calls. Each `CarModel` holds the pose of
 * one car, and `sync` turns the poses into instance matrices.
 */
export class CarGrid {
  readonly group = new THREE.Group();
  readonly cars: CarModel[];
  /** Your best lap, driving beside you as light. */
  readonly ghost: THREE.Group;
  readonly ghostPaint = new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.2, depthWrite: false });
  /** Materials that mirror the street. */
  readonly shiny: THREE.MeshPhysicalMaterial[] = [];
  private readonly batches: Batch[] = [];
  private readonly body: Set2[] = [];
  private readonly driver: Set2[] = [];
  private readonly helmet: Set2[] = [];
  private readonly flap: Set2;
  private readonly decals: Set2;
  private readonly shade: Batch;
  private readonly arm: Set2;
  private readonly tyre: { F: Set2; R: Set2 };
  private readonly face: { F: Batch; R: Batch };
  private readonly disc: { F: Batch; R: Batch };
  private readonly upright: { F: [left: Set2, right: Set2]; R: [left: Set2, right: Set2] };

  constructor(private readonly parts: CarParts, teams: readonly Team[]) {
    const source = (name: string) => parts.meshes.get(name)!.material as THREE.MeshStandardMaterial;
    const keep = <T extends THREE.MeshPhysicalMaterial>(m: T): T => {
      this.shiny.push(m);
      return m;
    };
    const paint = keep(paintMaterial(source('Hi_Paint')));
    const carbon = keep(carbonMaterial(source('Hi_Carbon')));
    const rubber = keep(tyreMaterial(source('Hi_Tyre_F')));
    const face = keep(faceMaterial(source('Hi_Face_F')));

    this.body.push(this.pair('Paint', paint), this.pair('Carbon', carbon));
    this.driver.push(this.pair('Driver', carbon));
    this.helmet.push(this.pair('Helmet', keep(helmetMaterial())), this.pair('Visor', keep(visorMaterial())));
    this.flap = this.pair('Flap', paint);
    this.decals = this.pair('Decals', keep(decalMaterial(stickerSheet(teams))), 1, false);
    this.arm = this.pair('Arm', carbon, ARMS * 4);
    this.tyre = { F: this.pair('Tyre_F', rubber, 2), R: this.pair('Tyre_R', rubber, 2) };
    const cover = (axle: string) => this.batch(parts.meshes.get(`Hi_Face_${axle}`)!.geometry, face, 2, false);
    this.face = { F: cover('F'), R: cover('R') };
    const hot = lampMaterial(0xff4a10, 'uHeat', 5);
    const glowing = (name: string, m: THREE.Material, n = 1) => {
      const b = this.batch(parts.meshes.get(name)!.geometry, m, n, false);
      markGlowing(b.mesh);
      return b;
    };
    this.disc = { F: glowing('Hi_Disc_F', hot, 2), R: glowing('Hi_Disc_R', hot, 2) };
    const tail = glowing('Hi_Tail', lampMaterial(0xff1808, 'uTail'));
    const screen = glowing('Hi_Screen', lampMaterial(0x35c8ff, 1.5));
    this.body.push([tail, tail], [screen, screen]);
    const upright = (axle: string): [Set2, Set2] => {
      const pick = (lod: string) => parts.meshes.get(`${lod}_Upright_${axle}`)!.geometry;
      return [
        [this.batch(pick('Hi'), carbon, 1, true), this.batch(pick('Lo'), carbon, 1, true)],
        [this.batch(mirrored(pick('Hi')), carbon, 1, true), this.batch(mirrored(pick('Lo')), carbon, 1, true)],
      ];
    };
    this.upright = { F: upright('F'), R: upright('R') };
    const ground = parts.meshes.get('Ground')!;
    this.shade = this.batch(ground.geometry, shadeMaterial(ground.material as THREE.MeshStandardMaterial), 1, false);
    this.shade.mesh.renderOrder = -1;

    this.cars = teams.slice(0, MAX_CARS).map((team, i) => {
      setLivery(i, team, i === 0 ? 0 : i % 3);
      const car = new CarModel(i);
      this.group.add(car.group);
      return car;
    });
    this.group.add(...this.batches.map((b) => b.mesh));
    this.ghost = this.buildGhost();
  }

  private batch(g: THREE.BufferGeometry, m: THREE.Material, perCar: number, shadow: boolean): Batch {
    const b = new Batch(g, m, perCar, shadow);
    this.batches.push(b);
    return b;
  }

  private pair(name: string, m: THREE.Material, perCar = 1, shadow = true): Set2 {
    return [this.batch(this.parts.meshes.get(`Hi_${name}`)!.geometry, m, perCar, shadow), this.batch(this.parts.meshes.get(`Lo_${name}`)!.geometry, m, perCar, shadow)];
  }

  private buildGhost(): THREE.Group {
    const group = new THREE.Group();
    const m = this.ghostPaint;
    const add = (name: string, x = 0, y = 0, z = 0, turn = 0) => {
      const mesh = new THREE.Mesh(this.parts.meshes.get(`Lo_${name}`)!.geometry, m);
      mesh.position.set(x, y, z);
      mesh.rotation.y = turn;
      group.add(mesh);
      return mesh;
    };
    for (const name of ['Paint', 'Carbon']) add(name);
    const flap = this.parts.meshes.get('Lo_Flap')!.position;
    add('Flap', flap.x, flap.y, flap.z).rotation.x = -0.62;
    for (const [i, c] of CORNERS_OF_CAR.entries()) add(i < 2 ? 'Tyre_F' : 'Tyre_R', c.x, TYRE_RADIUS, c.z, c.x > 0 ? Math.PI : 0);
    return group;
  }

  /** Writes every visible car into the batches. Call once a frame, after the camera has moved. */
  sync(camera: THREE.PerspectiveCamera): void {
    for (const b of this.batches) b.mesh.count = 0;
    const eye = camera.getWorldPosition(V.eye);
    camera.getWorldDirection(V.ahead);
    for (const car of this.cars) {
      if (!car.group.visible) continue;
      V.at.copy(car.group.position).sub(eye);
      const distance = V.at.length();
      if (distance > FAR || (distance > 30 && V.at.dot(V.ahead) < 0)) continue;
      this.write(car, distance < NEAR * Math.max(1, 50 / camera.fov) ? 0 : 1, distance);
    }
    for (const b of this.batches) b.finish();
  }

  private write(car: CarModel, lod: 0 | 1, distance: number): void {
    const i = car.index;
    car.group.updateMatrixWorld(true);
    const chassis = car.group.matrixWorld;
    const body = car.body.matrixWorld;
    carUniforms.uSmear.value[i] = Math.min(2.6, (Math.abs(car.speed) / TYRE_RADIUS) * SHUTTER);
    carUniforms.uHeat.value[i] = car.heat;
    carUniforms.uTail.value[i] = car.tail;

    for (const set of this.body) set[lod].add(body, i);
    if (car.headVisible) {
      for (const set of this.driver) set[lod].add(body, i);
      for (const set of this.helmet) set[lod].add(car.helmet.matrixWorld, i);
    }
    this.flap[lod].add(car.flap.matrixWorld, i);
    if (distance < 160) this.decals[lod].add(body, i);
    if (distance < 260) this.shade.add(M.arm.makeTranslation(0, 0.012, 0).premultiply(chassis), i);

    for (let k = 0; k < 4; k++) {
      const front = k < 2;
      const axle = front ? 'F' : 'R';
      const right = k % 2 === 1;
      const { hub, spin } = car.wheels[k];
      // The left wheel turned half round is the right wheel.
      M.wheel.copy(spin.matrixWorld);
      if (right) M.wheel.multiply(M.turn);
      this.tyre[axle][lod].add(M.wheel, i);
      if (distance < 200) this.face[axle].add(M.wheel, i);
      this.disc[axle].add(M.wheel, i);
      this.upright[axle][right ? 1 : 0][lod].add(hub.matrixWorld, i);
      if (distance > 120) continue;
      // Each arm is one straight link. It spans two joints, wherever the springs have put them.
      for (let n = 0; n < ARMS; n++) {
        const side = right ? -1 : 1;
        const a = V.a.copy(this.parts.inner[axle][n]).setX(this.parts.inner[axle][n].x * side).applyMatrix4(body);
        const b = V.b.copy(this.parts.outer[axle][n]).setX(this.parts.outer[axle][n].x * side).applyMatrix4(hub.matrixWorld);
        link(a, b, V.up.setFromMatrixColumn(chassis, 1), M.arm);
        this.arm[lod].add(M.arm, i);
      }
    }
  }
}

/** Places a one-metre strut (along -Z, flat in X) between two points. */
export function link(a: THREE.Vector3, b: THREE.Vector3, up: THREE.Vector3, out: THREE.Matrix4): THREE.Matrix4 {
  const back = V.back.subVectors(a, b);
  const length = back.length();
  back.divideScalar(length);
  const x = V.x.crossVectors(up, back).normalize();
  const y = V.y.crossVectors(back, x);
  return out.makeBasis(x, y, back.multiplyScalar(length)).setPosition(a);
}

const V = { eye: new THREE.Vector3(), ahead: new THREE.Vector3(), at: new THREE.Vector3(), a: new THREE.Vector3(), b: new THREE.Vector3(), up: new THREE.Vector3(), back: new THREE.Vector3(), x: new THREE.Vector3(), y: new THREE.Vector3() };
const M = { wheel: new THREE.Matrix4(), arm: new THREE.Matrix4(), turn: new THREE.Matrix4().makeRotationY(Math.PI) };
