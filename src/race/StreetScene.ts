import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { hash2 } from '../core/math';
import { palmGeometry, TRAFFIC_PAINT, trafficCarGeometry } from '../world/AvenueLife';
import { onLandmarkPad, terrainHeight } from '../world/heightfield';
import { flagTexture } from '../world/landmarks/LandmarkSystem';
import { cypressGeometry } from '../world/props';
import { siteById } from '../world/landmarkSites';
import { circuit, CORNERS, START_S } from './circuit';
import { BLUE, CityKit, createCityMaterial, FINISH, TURQUOISE, WALL } from './CityKit';
import { createGlowMaterial, glowMesh } from '../effects/glowMaterial';
import { buildTrack, cushion, fenced, MEDINA, wallAt } from './TrackMesh';

const kasbah = siteById('kasbah');
const cornerS = (name: string) => CORNERS.find((c) => c.name === name)!.s;
const SOUK = { from: cornerS('Sidi Bou Makhlouf') + 40, to: cornerS('The climb') - 40 };
const STAND = { from: START_S - 95, to: START_S + 45 };
const BUCKET = 130;

interface Item {
  p: THREE.Vector3;
  yaw: number;
  scale: number;
  color?: number;
}

type District = 'avenue' | 'souk' | 'climb' | 'kasbah' | 'medina' | 'lower';

function district(s: number): District {
  if (s > cornerS('Avenue corner') + 40 || s < cornerS('Porte de Tunis') + 60) return 'avenue';
  if (s < SOUK.from) return 'lower';
  if (s < SOUK.to) return 'souk';
  if (s < cornerS('Hairpin') - 60) return 'climb';
  if (s < MEDINA.from - 20) return 'kasbah';
  if (s < MEDINA.to) return 'medina';
  return 'lower';
}

/** Leafy or flowering mass made of loose petals. Leaves are lit as one soft volume. */
function foliage(count: number, rx: number, ry: number, rz: number, y: number, size: number, palette: number[], seed: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const c = new THREE.Color();
  const m = new THREE.Matrix4();
  const e = new THREE.Euler();
  const p = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const r = (k: number) => hash2(i, k, seed);
    const a = r(1) * Math.PI * 2;
    const h = r(2) * 2 - 1;
    const f = Math.sqrt(1 - h * h);
    const lump = 0.72 + 0.32 * Math.sin(a * 3 + seed) * Math.cos(h * 4) + 0.12 * r(3);
    const n = new THREE.Vector3(Math.cos(a) * f, h, Math.sin(a) * f);
    m.makeRotationFromEuler(e.set(r(4) * 6.3, r(5) * 6.3, r(6) * 6.3));
    m.setPosition(n.x * rx * lump, y + n.y * ry * lump, n.z * rz * lump);
    c.setHex(palette[Math.floor(r(7) * palette.length)]).multiplyScalar(0.7 + 0.5 * r(8) + 0.2 * h);
    for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
      p.set(u * size * (0.7 + 0.5 * r(9)), v * size, 0).applyMatrix4(m);
      positions.push(p.x, p.y, p.z);
      normals.push(n.x, n.y * 0.8 + 0.3, n.z);
      colors.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return g;
}

function tinted(g: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const out = g.index ? g.toNonIndexed() : g;
  out.deleteAttribute('uv');
  const c = new THREE.Color(hex);
  const n = out.getAttribute('position').count;
  out.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: n * 3 }, (_, i) => [c.r, c.g, c.b][i % 3]), 3));
  return out;
}

const PINK = [0xd81b72, 0xe0347f, 0xc2185b, 0xe85a9c, 0xb5135c, 0x4c6b2a];
const GREEN = [0x51702e, 0x668438, 0x3f5a26, 0x78933f];

/** Everything beside the road: houses, walls, planting, lamps, stands and people. */
export class StreetScene {
  private readonly crowdNear = this.personGeometry();
  private readonly crowdFar = this.simplePerson();
  private crowd: THREE.InstancedMesh[] = [];
  readonly group = new THREE.Group();
  /** Five start lights, set by the race. */
  readonly lights: THREE.ShaderMaterial[] = [];
  private readonly kit = new CityKit();
  private readonly time = { value: 0 };
  private readonly excitement = { value: 0 };
  private readonly palms: Item[] = [];
  private readonly cypresses: Item[] = [];
  private readonly bougainvillea: Item[] = [];
  private readonly trees: Item[] = [];
  private readonly people: Item[] = [];
  private readonly lamps: Item[] = [];
  private readonly lanterns: Item[] = [];
  private readonly flags: Item[] = [];
  private readonly parked: Item[] = [];
  private readonly posts: Item[] = [];
  private readonly foam: Item[] = [];
  private seed = 1;

  constructor() {
    this.group.add(buildTrack());
    this.buildFrontages();
    this.buildBackRows();
    this.buildArches();
    this.buildMosque();
    this.buildStands();
    this.buildGantry();
    this.dressRoad();
    this.group.add(this.kit.build(createCityMaterial()));
    this.plant();
  }

  private random(): number {
    return hash2(this.seed++, 977);
  }

  private pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.random() * list.length)];
  }

  /** Aims the kit at a spot beside the road, facing it. `gap` is measured from the wall. */
  private beside(s: number, side: number, gap: number, lift = 0.15): void {
    const i = circuit.indexAt(s);
    const lat = side * (wallAt(i, side) + gap);
    const p = { x: 0, y: 0, z: 0 };
    circuit.place(s, lat, p);
    const at = circuit.at(s);
    // Right-hand normal is (cos, sin) of the heading, so buildings turn to face back across it.
    const yaw = at.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
    this.kit.frame(Math.floor(circuit.wrapS(s) / BUCKET), p.x, p.y + lift, p.z, yaw);
  }

  /** True when a footprint in the current frame stays clear of the whole circuit and the monuments. */
  private fits(w: number, d: number, clearance: number): boolean {
    for (const [x, z] of [[-w / 2, 0], [0, 0], [w / 2, 0], [-w / 2, -d], [w / 2, -d], [0, -d]]) {
      const p = this.kit.world(x, 0, z);
      if (onLandmarkPad(p.x, p.z, 3)) return false;
      const near = circuit.locate(p.x, p.z, 40);
      if (!near) continue;
      const side = Math.sign(near.lat) || 1;
      if (Math.abs(near.lat) < wallAt(near.index, side) + clearance) return false;
    }
    return true;
  }

  private put(list: Item[], x: number, y: number, z: number, scale = 1, color?: number, turn = 0): void {
    list.push({ p: this.kit.world(x, y, z), yaw: this.kit.facing + turn, scale, color });
  }

  // --- Buildings ---

  private buildFrontages(): void {
    for (const side of [-1, 1]) {
      let s = 0;
      while (s < circuit.length) {
        const zone = district(s);
        const w = zone === 'avenue' ? 11 + 7 * this.random() : 7 + 5 * this.random();
        const middle = s + w / 2;
        const i = circuit.indexAt(middle);
        const stretch = 1 - circuit.curvature[i] * side * (wallAt(i, side) + 5);
        s += (w + 0.15) / Math.max(0.45, stretch);
        if (middle > circuit.length - 2) break;
        const inStand = side < 0 && middle > STAND.from - 12 && middle < STAND.to + 12;
        if (inStand) continue;
        if (zone === 'avenue' && side < 0) {
          this.park(middle, side, w);
          continue;
        }
        if (zone === 'kasbah') {
          if (side < 0) this.rampart(middle, side, w);
          else this.overlook(middle, side, w);
          continue;
        }
        if (zone === 'climb' && (side < 0 || this.random() < 0.45)) {
          if (side < 0) this.overlook(middle, side, w);
          else this.rampart(middle, side, w, 4.5);
          continue;
        }
        const depth = 8 + 4 * this.random();
        const gap = zone === 'avenue' ? 4.4 : zone === 'medina' ? 2.0 + 0.7 * this.random() : 2.6 + 1.2 * this.random();
        this.beside(middle, side, gap);
        if (!this.fits(w, depth, 1.2)) {
          this.beside(middle, side, 0.9);
          if (this.fits(w, 1, 0.5)) this.lowWall(w);
          continue;
        }
        this.house(w, depth, zone);
      }
    }
  }

  private house(w: number, d: number, zone: District): void {
    const k = this.kit;
    const r = () => this.random();
    const medina = zone === 'medina' || zone === 'souk';
    const storeys = zone === 'avenue' ? 2 + Math.floor(r() * 2.2) : 1 + Math.floor(r() * 2.5);
    const H = 3.5;
    const h = storeys * H + 0.3;
    const wall = this.pick(medina ? [WALL.white, WALL.white, WALL.white, WALL.cream, WALL.ochre, WALL.sand] : [WALL.white, WALL.cream, WALL.cream, WALL.ochre, WALL.rose, WALL.bare, WALL.white]);
    const trim = this.pick([BLUE, BLUE, 0x3aa0c4, 0x1f7a9c, 0x2a8f7d]);
    const tone = 0.92 + 0.1 * r();
    k.box(w, h + 9, d, 0, -9, -d / 2, wall, FINISH.plaster, tone);

    // Painted dado, as in the lanes near the zaouia.
    if (medina && r() < 0.5) k.box(w + 0.05, 1.25, 0.06, 0, 0, 0, this.pick([TURQUOISE, 0x4aa7c9, 0x2f8f86]));

    // Roof line.
    const roof = r();
    if (roof < 0.24) {
      const rise = 1.5;
      const run = d / 2 + 0.4;
      const tiles = new THREE.BufferGeometry();
      const a = w / 2 + 0.3;
      const P = [[-a, h, 0.5], [a, h, 0.5], [a, h + rise, -run + 0.4], [-a, h + rise, -run + 0.4], [a, h, -d - 0.4], [-a, h, -d - 0.4]];
      tiles.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 2, 0, 2, 3, 3, 2, 4, 3, 4, 5, 1, 4, 2, 5, 0, 3].flatMap((q) => P[q]), 3));
      tiles.computeVertexNormals();
      k.add(tiles, 0xa4502f, FINISH.tile);
    } else {
      k.box(w + 0.16, 0.7, 0.28, 0, h, -0.06, wall, FINISH.plaster, tone * 1.03);
      k.box(0.28, 0.7, d, -w / 2 + 0.1, h, -d / 2, wall, FINISH.plaster, tone);
      k.box(0.28, 0.7, d, w / 2 - 0.1, h, -d / 2, wall, FINISH.plaster, tone);
      k.box(w + 0.3, 0.14, 0.42, 0, h - 0.12, 0.02, wall, FINISH.plaster, 1.06);
      if (roof > 0.88 && medina) k.add(new THREE.SphereGeometry(2, 18, 8, 0, 6.2832, 0, Math.PI / 2).translate(0, h + 0.1, -d / 2), WALL.white);
      else if (r() < 0.5) {
        const x = (r() - 0.5) * w * 0.5;
        k.box(3, 2.5, 3.2, x, h, -d * 0.6, wall, FINISH.plaster, 0.95);
        k.box(0.9, 1.9, 0.05, x, h, -d * 0.6 + 1.62, trim, FINISH.gloss);
      }
      // Dishes and water tanks.
      if (r() < 0.6) {
        const x = (r() - 0.5) * w * 0.7;
        k.add(new THREE.SphereGeometry(0.55, 10, 4, 0, 6.2832, 0, 0.9).scale(1, 0.5, 1).rotateX(1.1).translate(x, h + 1.5, -1), 0xd8d6cf);
        k.box(0.06, 1.2, 0.06, x, h + 0.4, -1.2, 0x55585c);
      }
      if (r() < 0.4) k.add(new THREE.CylinderGeometry(0.55, 0.55, 1.3, 12).translate((r() - 0.5) * w * 0.6, h + 1.1, -d * 0.35), 0xe8e4da);
    }

    // Openings.
    const bays = Math.max(2, Math.round(w / 3.1));
    const pitch = w / bays;
    const shop = zone === 'avenue' || (zone === 'souk' && r() < 0.65) || (zone === 'lower' && r() < 0.3);
    const door = Math.floor(r() * bays);
    for (let floor = 0; floor < storeys; floor++) {
      const y = floor * H;
      const shutters = r() < 0.55;
      for (let b = 0; b < bays; b++) {
        const x = (b + 0.5) * pitch - w / 2;
        if (floor === 0 && shop) {
          k.box(pitch * 0.78, 2.7, 0.06, x, 0.05, 0.02, r() < 0.45 ? 0x1b2126 : this.pick([trim, 0x6d7276, 0x8a5a35]), FINISH.gloss);
          k.box(pitch * 0.86, 0.12, 0.12, x, 2.75, 0.03, wall, FINISH.plaster, 0.8);
          continue;
        }
        if (floor === 0 && b === door) {
          k.arch(1.7, 2.95, x, 0, 0.03, 0xd6bd92, FINISH.stone);
          k.arch(1.25, 2.6, x, 0, 0.05, trim, FINISH.gloss);
          k.box(0.04, 2.0, 0.05, x, 0, 0.05, 0x123040);
          continue;
        }
        if (r() < 0.14) continue;
        const wy = y + 1.15;
        if (medina && floor > 0 && r() < 0.42) this.bayWindow(x, wy - 0.15, trim);
        else {
          const ww = medina ? 0.95 : 1.1;
          const wh = floor === 0 ? 1.15 : 1.6;
          k.box(ww + 0.24, wh + 0.24, 0.07, x, wy - 0.12, 0.02, WALL.white);
          k.box(ww, wh, 0.06, x, wy, 0.04, 0x16202a, FINISH.gloss);
          k.box(0.06, wh, 0.05, x, wy, 0.06, trim);
          k.box(ww, 0.05, 0.05, x, wy + wh * 0.55, 0.06, trim);
          k.box(ww + 0.4, 0.09, 0.24, x, wy - 0.18, 0.08, wall, FINISH.plaster, 0.92);
          if (floor === 0 && medina) for (let q = -2; q <= 2; q++) k.box(0.035, wh, 0.035, x + q * ww * 0.2, wy, 0.16, trim, FINISH.gloss);
          else if (shutters) for (const e of [-1, 1]) k.box(ww * 0.48, wh, 0.05, x + e * ww * 0.77, wy, 0.07, trim, FINISH.gloss);
        }
        if (r() < 0.1) k.box(0.8, 0.55, 0.34, x + pitch * 0.36, wy + 0.5, 0.2, 0xd9d7d0);
      }
      if (floor > 0 && !medina && r() < 0.6) this.balcony(w * (0.35 + 0.5 * r()), (r() - 0.5) * w * 0.2, y, trim);
    }
    if (shop) this.awning(w * (0.6 + 0.35 * r()), (r() - 0.5) * w * 0.08);

    // Drainpipe, lantern, flowers.
    if (r() < 0.5) k.box(0.1, h, 0.1, w / 2 - 0.35, 0, 0.08, 0x8b9299);
    if (r() < (medina ? 0.75 : 0.25)) this.lantern((r() - 0.5) * w * 0.8, 3.15);
    if (r() < (medina ? 0.5 : 0.25)) this.put(this.bougainvillea, (r() < 0.5 ? -1 : 1) * w * 0.4, h - 0.5 - r() * 1.2, 0.35, 0.8 + 0.5 * r());
    if (medina && r() < 0.55) for (let q = 0; q < 2; q++) this.put(this.bougainvillea, (r() - 0.5) * w * 0.9, 0.4, 0.45, 0.24 + 0.12 * r());
    if (medina && r() < 0.22) {
      // Rugs and shawls hung out for sale.
      const x = (r() - 0.5) * w * 0.7;
      k.box(1.1, 1.8, 0.05, x, 1.1, 0.13, this.pick([0x8c1d2f, 0xb8452a, 0x3b1d2a, 0xc98a2b, 0x274a63]));
      k.box(1.1, 0.16, 0.06, x, 1.3, 0.14, 0xe3c88f);
    }
    this.sideWindows(w, d, storeys, trim);
  }

  private sideWindows(w: number, d: number, storeys: number, trim: number): void {
    const k = this.kit;
    for (const e of [-1, 1]) {
      for (let f = 1; f < storeys; f++) {
        if (this.random() < 0.4) continue;
        const z = -d * (0.3 + 0.4 * this.random());
        k.box(0.08, 1.45, 1.15, (e * w) / 2, f * 3.5 + 1, z, WALL.white);
        k.box(0.12, 1.2, 0.9, (e * w) / 2, f * 3.5 + 1.12, z, this.random() < 0.6 ? trim : 0x16202a, FINISH.gloss);
      }
    }
  }

  /** Projecting blue lattice window with a curved foot. */
  private bayWindow(x: number, y: number, color: number): void {
    const k = this.kit;
    const w = 1.35;
    const h = 1.85;
    const d = 0.62;
    k.box(w - 0.1, h, d - 0.08, x, y, d / 2 - 0.04, 0x10202b, FINISH.gloss);
    k.box(w + 0.16, 0.1, d + 0.14, x, y + h, d / 2, color, FINISH.gloss);
    k.box(w + 0.06, 0.1, d + 0.05, x, y - 0.08, d / 2, color, FINISH.gloss);
    for (let i = 0; i <= 6; i++) k.box(0.045, h, 0.045, x - w / 2 + (i * w) / 6, y, d, color, FINISH.gloss);
    for (const q of [0.3, 0.62]) k.box(w, 0.06, 0.05, x, y + h * q, d, color, FINISH.gloss);
    for (const e of [-1, 1]) {
      for (let i = 0; i < 3; i++) k.box(0.045, h, 0.045, x + (e * w) / 2, y, 0.05 + i * 0.22, color, FINISH.gloss);
      k.box(0.05, 0.06, d, x + (e * w) / 2, y + h * 0.62, d / 2, color, FINISH.gloss);
    }
    k.box(w * 0.8, 0.22, d * 0.62, x, y - 0.3, d * 0.31, color, FINISH.gloss, 0.8);
    k.box(w * 0.55, 0.2, d * 0.3, x, y - 0.5, d * 0.15, color, FINISH.gloss, 0.7);
  }

  private balcony(w: number, x: number, y: number, color: number): void {
    const k = this.kit;
    k.box(w, 0.16, 1.05, x, y - 0.05, 0.5, WALL.cream);
    k.box(w, 0.06, 0.05, x, y + 0.98, 1.0, color, FINISH.gloss);
    for (const e of [-1, 1]) k.box(0.05, 0.06, 1, x + (e * w) / 2, y + 0.98, 0.5, color, FINISH.gloss);
    const n = Math.round(w / 0.28);
    for (let i = 0; i <= n; i++) k.box(0.03, 0.9, 0.03, x - w / 2 + (i * w) / n, y + 0.1, 1.0, color, FINISH.gloss);
  }

  private awning(w: number, x: number): void {
    const main = this.pick([0xb3261e, 0xd9822b, 0x1f6f8b, 0x2f7d4f, 0xe5dcc5, 0x8a2140]);
    const stripes = Math.max(4, Math.round(w / 0.55));
    const pitch = w / stripes;
    for (let i = 0; i < stripes; i++) {
      const g = new THREE.BoxGeometry(pitch, 0.05, 1.7).rotateX(0.38).translate(x - w / 2 + (i + 0.5) * pitch, 2.85, 0.85);
      this.kit.add(g, i % 2 ? 0xf3ead8 : main);
      this.kit.box(pitch, 0.24, 0.03, x - w / 2 + (i + 0.5) * pitch, 2.3, 1.64, i % 2 ? 0xf3ead8 : main);
    }
  }

  private lantern(x: number, y: number): void {
    const k = this.kit;
    k.box(0.04, 0.04, 0.55, x, y + 0.5, 0.28, 0x15171a);
    k.box(0.22, 0.05, 0.22, x, y + 0.42, 0.52, 0x15171a);
    k.box(0.16, 0.04, 0.16, x, y, 0.52, 0x15171a);
    for (const a of [-1, 1]) for (const b of [-1, 1]) k.box(0.025, 0.4, 0.025, x + a * 0.09, y + 0.03, 0.52 + b * 0.09, 0x15171a);
    this.put(this.lanterns, x, y + 0.22, 0.52);
  }

  private lowWall(w: number): void {
    this.kit.box(w + 0.3, 2.1 + 6, 0.4, 0, -6, 0, WALL.white);
    this.kit.box(w + 0.4, 0.14, 0.55, 0, 2.1, 0, WALL.white, FINISH.plaster, 1.05);
    if (this.random() < 0.6) this.put(this.bougainvillea, (this.random() - 0.5) * w * 0.6, 2.0, 0.1, 0.9 + 0.5 * this.random());
  }

  /** Tall dressed-stone wall under the Kasbah, with merlons and buttresses. */
  private rampart(s: number, side: number, w: number, base = 8.5): void {
    const k = this.kit;
    this.beside(s, side, 3.3);
    if (!this.fits(w, 2, 1.4)) return;
    const h = base + 1.2 * Math.sin(s / 47);
    const width = w * 1.12 + 0.6;
    k.box(width, h + 8, 1.6, 0, -8, -0.8, WALL.ochre, FINISH.stone, 0.92);
    k.box(width, 0.3, 1.9, 0, h - 1.3, -0.8, WALL.sand, FINISH.stone, 0.9);
    if (base > 6) for (let x = -width / 2 + 0.8; x < width / 2 - 0.4; x += 1.75) {
      k.box(0.95, 0.75, 0.6, x, h, -0.4, WALL.ochre, FINISH.stone, 0.95);
      k.add(new THREE.ConeGeometry(0.62, 0.5, 4).rotateY(Math.PI / 4).scale(1, 1, 0.65).translate(x, h + 1, -0.4), WALL.ochre, FINISH.stone, 0.95);
    }
    if (this.random() < 0.4) k.box(2.2, h * 0.75 + 8, 1.4, (this.random() - 0.5) * w * 0.5, -8, 0.3, WALL.sand, FINISH.stone, 0.85);
    else if (this.random() < 0.4) {
      k.arch(2.2, 3.4, 0, 0, 0.02, 0x2a1d14);
      this.lantern(1.7, 3.0);
    }
    if (this.random() < 0.5) this.put(this.cypresses, (this.random() - 0.5) * w, -0.3, 1.1, 0.5 + 0.35 * this.random());
    if (this.random() < 0.25) this.put(this.bougainvillea, (this.random() - 0.5) * w, h * 0.6, 0.3, 1.2 + 0.5 * this.random());
  }

  /** Stone parapet on the valley side, open to the view, with a cypress here and there. */
  private overlook(s: number, side: number, w: number): void {
    this.beside(s, side, 4.2);
    if (!this.fits(w, 1, 0.8)) return;
    this.kit.box(w * 1.12 + 0.6, 0.95 + 6, 0.5, 0, -6, 0, WALL.sand, FINISH.stone, 0.95);
    this.kit.box(w * 1.12 + 0.7, 0.14, 0.66, 0, 0.95, 0, WALL.cream);
    if (this.random() < 0.6) this.put(this.cypresses, (this.random() - 0.5) * w, -1, -1.6, 0.65 + 0.5 * this.random());
    if (this.random() < 0.35) this.put(this.trees, (this.random() - 0.5) * w, -1.2, -2.4, 0.8 + 0.4 * this.random());
    if (this.random() < 0.3) this.put(this.bougainvillea, (this.random() - 0.5) * w, 0.9, 0.05, 0.8 + 0.4 * this.random());
  }

  /** White balustrade and planting on the garden side of the avenue. */
  private park(s: number, side: number, w: number): void {
    const k = this.kit;
    this.beside(s, side, 4.3);
    if (!this.fits(w, 1, 0.8)) return;
    k.box(w + 0.3, 0.35 + 5, 0.42, 0, -5, 0, WALL.white);
    k.box(w + 0.3, 0.14, 0.42, 0, 1.0, 0, WALL.white);
    for (let x = -w / 2 + 0.25; x < w / 2; x += 0.5) {
      k.add(new THREE.CylinderGeometry(0.075, 0.12, 0.66, 6).translate(x, 0.68, 0), WALL.white);
    }
    const r = () => this.random();
    this.put(this.cypresses, (r() - 0.5) * w, -0.8, -2.5 - 2 * r(), 0.95 + 0.6 * r());
    if (r() < 0.6) this.put(this.trees, (r() - 0.5) * w, -0.8, -4 - 3 * r(), 1.1 + 0.5 * r());
    for (let i = 0; i < 3; i++) if (r() < 0.75) this.put(this.bougainvillea, (r() - 0.5) * w, 0.6 + 0.8 * r(), -0.7, 1.1 + 0.8 * r());
  }

  /** Plainer houses behind the frontage, stepping up the slope. */
  private buildBackRows(): void {
    const k = this.kit;
    for (const side of [-1, 1]) {
      for (const row of [0, 1]) {
        for (let s = 6 + row * 5; s < circuit.length; s += 12 + 3 * this.random()) {
          const zone = district(s);
          if (zone === 'kasbah' && side < 0) continue;
          if (zone === 'avenue' && side < 0) continue;
          this.beside(s, side, 17 + row * 12 + 3 * this.random());
          const w = 8 + 4 * this.random();
          const d = 7 + 3 * this.random();
          if (!this.fits(w, d, 13)) continue;
          const c = k.world(0, 0, -d / 2);
          if (Math.hypot(c.x - kasbah.x, c.z - kasbah.z) < 125) continue;
          const ground = terrainHeight(c.x, c.z);
          const h = 3.6 * (1 + Math.floor(this.random() * 2.4));
          k.frame(Math.floor(s / BUCKET), c.x, ground, c.z, k.facing + (this.random() - 0.5) * 0.3);
          const wall = this.pick([WALL.white, WALL.white, WALL.cream, WALL.ochre, WALL.sand, WALL.bare]);
          k.box(w, h + 9, d, 0, -8, 0, wall, FINISH.plaster, 0.93 + 0.1 * this.random());
          k.box(w + 0.2, 0.55, 0.3, 0, h + 1, d / 2, wall);
          for (const e of [-1, 1]) k.box(0.3, 0.55, d, (e * w) / 2, h + 1, 0, wall);
          const trim = this.pick([BLUE, 0x3aa0c4, 0x6d4a33]);
          for (let y = 1.6; y < h; y += 3.4) {
            for (const x of [-0.28, 0.02, 0.3]) {
              if (this.random() < 0.25) continue;
              k.box(1, 1.35, 0.1, x * w, y, d / 2, trim, FINISH.gloss);
              k.box(0.1, 1.35, 1, (side * w) / 2, y, x * d, trim, FINISH.gloss);
              k.box(0.1, 1.35, 1, (-side * w) / 2, y, x * d, trim, FINISH.gloss);
            }
          }
          if (this.random() < 0.3) this.put(this.cypresses, w * 0.7, -0.5, 1, 0.6 + 0.5 * this.random());
        }
      }
    }
  }

  // --- Set pieces ---

  /** Arches over the lane in the medina, and the old town gate at its top. */
  private buildArches(): void {
    const span = (s: number, depth: number, height: number, color: number, finish: number, gate: boolean) => {
      const i = circuit.indexAt(s);
      const left = wallAt(i, -1) + 2.6;
      const right = wallAt(i, 1) + 2.6;
      const at = circuit.at(s);
      const p = { x: 0, y: 0, z: 0 };
      circuit.place(s, (right - left) / 2, p);
      // Local +Z faces oncoming cars.
      this.kit.frame(Math.floor(s / BUCKET), p.x, p.y, p.z, at.heading);
      const half = (left + right) / 2;
      const open = half - 1.4;
      const shape = new THREE.Shape();
      shape.moveTo(-half - 1.5, -2);
      shape.lineTo(-open, -2);
      shape.lineTo(-open, height * 0.55);
      shape.absellipse(0, height * 0.55, open, height * 0.45, Math.PI, 0, true);
      shape.lineTo(open, -2);
      shape.lineTo(half + 1.5, -2);
      const top = height + (gate ? 3.4 : 1.1);
      shape.lineTo(half + 1.5, top);
      shape.lineTo(-half - 1.5, top);
      this.kit.add(new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 20 }).translate(0, 0, -depth / 2), color, finish);
      this.kit.box(half * 2 + 3.4, 0.3, depth + 0.4, 0, top - 0.25, 0, gate ? WALL.sand : WALL.white, finish);
      for (const e of [-1, 1]) {
        this.kit.box(0.04, 0.9, 0.04, e * open * 0.45, height * 0.92 - 0.9, 0, 0x15171a);
        this.put(this.lanterns, e * open * 0.45, height * 0.92 - 1.0, 0, 1.7);
      }
      if (gate) {
        for (let x = -half - 1; x <= half + 1; x += 2) {
          for (const z of [-depth / 2 + 0.3, depth / 2 - 0.3]) this.kit.box(1.1, 1.2, 0.6, x, top, z, color, finish);
        }
        for (const e of [-1, 1]) {
          this.kit.box(4, top + 5, depth + 2.4, e * (half + 2.6), -3, 0, color, finish, 0.93);
          this.kit.box(4.4, 0.4, depth + 2.8, e * (half + 2.6), top + 1.2, 0, WALL.sand, finish);
          this.put(this.flags, e * (half + 2.6), top + 4.4, 0, 2.2);
          this.kit.box(0.1, 4.2, 0.1, e * (half + 2.6) - 1.2, top + 1.6, 0, 0x8a8d91, FINISH.gloss);
        }
      } else {
        for (const e of [-1, 1]) this.put(this.bougainvillea, e * (open - 0.5), top - 0.3, depth / 2 + 0.2, 1.3);
      }
    };
    span(MEDINA.from + 4, 4.5, 8.2, WALL.ochre, FINISH.stone, true);
    for (let s = MEDINA.from + 62; s < MEDINA.to - 20; s += 58) span(s, 1.2 + 1.6 * hash2(Math.round(s), 3), 6.6, WALL.white, FINISH.plaster, false);
    span(SOUK.to - 20, 2.4, 7, WALL.white, FINISH.plaster, false);
  }

  /** White mosque with the square, yellow-panelled minaret, seen against the sun at the end of the avenue. */
  private buildMosque(): void {
    const k = this.kit;
    this.beside(cornerS('Porte de Tunis') - 92, -1, 9.5, 0);
    const w = WALL.white;
    const yellow = 0xe6c27a;
    const tower = 6.4;
    const h = 23;
    k.box(tower, h + 8, tower, 0, -8, 0, w);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box(0.7, h, 0.7, (x * tower) / 2, 0, (z * tower) / 2, yellow);
    for (let side = 0; side < 4; side++) {
      const face = (side * Math.PI) / 2;
      const at = (g: THREE.BufferGeometry, color: number, finish: number = FINISH.plaster) => k.add(g.rotateY(face), color, finish);
      at(new THREE.BoxGeometry(tower - 2, 9.5, 0.12).translate(0, 8.2, tower / 2 + 0.02), yellow);
      at(new THREE.BoxGeometry(tower - 2.5, 9, 0.12).translate(0, 8.2, tower / 2 + 0.05), 0xefd9a4);
      at(new THREE.BoxGeometry(tower - 1.6, 1.1, 0.14).translate(0, 14.6, tower / 2 + 0.03), 0x3e8f8a, FINISH.gloss);
      for (const e of [-1, 1]) {
        const arch = new THREE.Shape();
        arch.moveTo(-0.72, 0);
        arch.lineTo(0.72, 0);
        arch.lineTo(0.72, 2.3);
        arch.absarc(0, 2.3, 0.72, 0, Math.PI, false);
        at(new THREE.ShapeGeometry(arch, 8).translate(e * 1.05, 16.6, tower / 2 + 0.06), 0x2a2018);
      }
    }
    k.box(tower + 1.1, 0.5, tower + 1.1, 0, h - 2, 0, w);
    k.box(tower + 1.3, 0.35, tower + 1.3, 0, h, 0, yellow);
    for (let i = -2; i <= 2; i++) for (const e of [-1, 1]) {
      k.box(0.8, 0.9, 0.35, i * 1.6, h + 0.3, (e * (tower + 0.9)) / 2, w);
      k.box(0.35, 0.9, 0.8, (e * (tower + 0.9)) / 2, h + 0.3, i * 1.6, w);
    }
    k.box(2.9, 5.6, 2.9, 0, h, 0, w);
    k.box(3.4, 0.3, 3.4, 0, h + 5.5, 0, yellow);
    k.add(new THREE.ConeGeometry(2, 2.6, 4).rotateY(Math.PI / 4).translate(0, h + 7.1, 0), 0x3e8f8a, FINISH.tile);
    k.box(0.09, 2.6, 0.09, 0, h + 8.2, 0, 0x3a2f22);
    for (const y of [8.9, 9.6, 10.1]) k.add(new THREE.SphereGeometry(0.26, 8, 6).translate(0, h + y, 0), 0xe7c065, FINISH.gloss);

    // Prayer hall with domes behind the tower.
    k.box(24, 13, 15, -15, -8, -5, w);
    k.box(24.4, 0.4, 15.4, -15, 4.8, -5, yellow);
    for (let i = 0; i < 6; i++) {
      k.arch(2.2, 3.6, -25 + i * 4, 0.2, 2.53, 0xe9dcc0);
      k.arch(1.6, 3.2, -25 + i * 4, 0.2, 2.56, i % 2 ? BLUE : 0x2a3b45, FINISH.gloss);
    }
    k.add(new THREE.CylinderGeometry(4.6, 4.6, 1.8, 24).translate(-15, 6, -5), w);
    k.add(new THREE.SphereGeometry(4.5, 28, 12, 0, 6.2832, 0, Math.PI / 2).scale(1, 1.05, 1).translate(-15, 6.9, -5), w);
    for (const e of [-1, 1]) k.add(new THREE.SphereGeometry(2.2, 18, 8, 0, 6.2832, 0, Math.PI / 2).translate(-15 + e * 8.4, 5, -4), w);
  }

  private buildStands(): void {
    const k = this.kit;
    const bay = 11.5;
    for (let s = STAND.from + bay / 2; s < STAND.to; s += bay + 0.5) {
      this.beside(s, -1, 4.6, 0);
      const rows = 9;
      for (let r = 0; r < rows; r++) {
        k.box(bay, 1.5 + r * 0.62 + 6, 0.95, 0, -6, -0.5 - r * 0.95, 0x8d9094, FINISH.plaster, 0.9);
        k.box(bay - 0.4, 0.1, 0.42, 0, 1.5 + r * 0.62 + 0.36, -0.7 - r * 0.95, r % 3 === 1 ? 0xf2f0ea : 0xb8202c, FINISH.gloss);
        for (let q = 0; q < 17; q++) {
          if (this.random() < 0.12) continue;
          this.put(this.people, -bay / 2 + 0.5 + q * 0.65 + 0.2 * this.random(), 1.5 + r * 0.62, -0.42 - r * 0.95, 0.92 + 0.14 * this.random(), this.shirt());
        }
      }
      // Roof on raked posts.
      k.box(bay + 0.5, 0.22, 10.4, 0, 11, -4.4, 0xf4f1ea);
      k.box(bay + 0.5, 0.9, 0.18, 0, 10.4, 0.85, 0xff6a00, FINISH.gloss);
      for (const e of [-1, 1]) k.box(0.22, 17, 0.22, (e * bay) / 2, -6, -9.3, 0xc9ccd0, FINISH.gloss);
    }
  }

  private shirt(): number {
    return this.pick([0xd3122e, 0xd3122e, 0xffffff, 0xf4efe4, 0xff6a00, 0xff6a00, 0x24406e, 0x1c1c20, 0x4c8bb0, 0xe5b84b, 0x3d6b45, 0x7a5a48]);
  }

  /** Start gantry with five lamps, banner and screens. */
  private buildGantry(): void {
    const k = this.kit;
    const s = START_S + 9;
    const i = circuit.indexAt(s);
    const at = circuit.at(s);
    const half = wallAt(i, 1) + 1.5;
    k.frame(Math.floor(s / BUCKET), at.x, at.y, at.z, at.heading);
    for (const e of [-1, 1]) {
      for (const z of [-0.5, 0.5]) k.box(0.2, 9.4, 0.2, e * half, 0, z, 0x2b2e33, FINISH.gloss);
      for (let y = 1; y < 9; y += 1.3) k.box(0.1, 0.1, 1, e * half, y, 0, 0x2b2e33, FINISH.gloss);
    }
    for (const y of [7, 9.2]) for (const z of [-0.5, 0.5]) k.box(half * 2, 0.18, 0.18, 0, y, z, 0x2b2e33, FINISH.gloss);
    k.box(6.2, 1.15, 0.3, 0, 5.75, 0.45, 0x0c0d0f, FINISH.gloss);

    const canvas = document.createElement('canvas');
    canvas.width = 2048;
    canvas.height = 256;
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#ff6a00';
    g.fillRect(0, 0, 2048, 256);
    g.fillStyle = '#131416';
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(430, 0);
    g.lineTo(330, 256);
    g.lineTo(0, 256);
    g.fill();
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    g.font = "italic 800 190px 'Saira Condensed', 'Arial Narrow', sans-serif";
    g.fillText('GRAND PRIX DU KEF', 1190, 138);
    g.fillStyle = '#ffffff';
    g.font = "700 150px 'Noto Naskh Arabic', 'Geeza Pro', 'Segoe UI', sans-serif";
    g.fillText('الكاف', 185, 128);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 8;
    const banner = new THREE.Mesh(new THREE.PlaneGeometry(half * 2 - 0.6, 2.05), new THREE.MeshStandardMaterial({ map, roughness: 0.6 }));
    banner.position.copy(k.world(0, 8.1, 0.64));
    banner.rotation.y = at.heading;
    this.group.add(banner);

    for (let n = 0; n < 5; n++) {
      const m = createGlowMaterial(0xff1206, 0.05);
      this.lights.push(m);
      const lamp = glowMesh(new THREE.CircleGeometry(0.36, 24), m);
      lamp.position.copy(k.world(-2.3 + n * 1.15, 6.32, 0.62));
      lamp.rotation.y = at.heading;
      this.group.add(lamp);
    }
  }

  /** Lamps, palms, parked cars, people, flags, fence posts and foam blocks. */
  private dressRoad(): void {
    const r = () => this.random();
    for (const side of [-1, 1]) {
      for (let s = 4; s < circuit.length; s += 2) {
        const zone = district(s);
        const i = circuit.indexAt(s);
        if (s % 4 === 0 && fenced(i, side)) {
          this.beside(s, side, 0.21, 0.95);
          this.put(this.posts, 0, 0, 0);
        }
        if (s % 2 === 0 && cushion(i, side) > 0.55) {
          this.beside(s, side, -0.42, 0);
          this.put(this.foam, 0, 0, 0, 1, Math.floor(s / 6) % 2 ? 0xc81e28 : 0xf1f1ee);
        }
        if (s % 32 === 4 && zone !== 'medina' && zone !== 'souk') {
          this.beside(s, side, 1.0);
          this.put(this.lamps, 0, 0, 0);
          for (const e of [-1, 1]) this.put(this.lanterns, e * 0.95, 6.75, 0, 1.6);
        }
        const inStand = side < 0 && s > STAND.from - 8 && s < STAND.to + 8;
        if (zone === 'avenue' && s % 18 === 4 && !inStand) {
          this.beside(s + 7, side, 2.7);
          this.put(this.palms, 0, 0, 0, 0.95 + 0.4 * r(), undefined, r() * 6);
        }
        if (zone === 'avenue' && side > 0 && s % 8 === 2 && r() < 0.6) {
          this.beside(s, side, 1.6, 0.14);
          this.put(this.parked, 0, 0, 0, 0.92, this.pick(TRAFFIC_PAINT), Math.PI / 2);
        } else if (!inStand) {
          const crowd = zone === 'avenue' ? 0.8 : zone === 'medina' || zone === 'souk' ? 0.55 : 0.3;
          for (let q = 0; q < 2; q++) {
            if (r() > crowd * (0.35 + 0.9 * Math.abs(Math.sin(s * 0.021 + side)))) continue;
            this.beside(s + r() * 2, side, 0.75 + r() * 1.0);
            this.put(this.people, 0, 0, 0, 0.9 + 0.18 * r(), this.shirt(), (r() - 0.5) * 0.8);
          }
        }
      }
    }
    // Lines of flags across the street.
    for (let s = START_S + 40; s < circuit.length + START_S - 60; s += 44) {
      const zone = district(circuit.wrapS(s));
      if (zone === 'kasbah' || zone === 'climb') continue;
      const i = circuit.indexAt(s);
      const at = circuit.at(s);
      const half = Math.min(wallAt(i, -1), wallAt(i, 1)) + 2.4;
      this.kit.frame(Math.floor(circuit.wrapS(s) / BUCKET), at.x, at.y, at.z, at.heading);
      for (let q = -5; q <= 5; q++) {
        const x = (q / 5.6) * half;
        this.put(this.flags, x, 7.6 + 1.1 * (q / 5.6) ** 2, 0, 1);
      }
      for (const e of [-1, 1]) {
        const cable = new THREE.BoxGeometry(half, 0.03, 0.03).rotateZ(e * 0.1).translate((e * half) / 2, 8.45, 0);
        this.kit.add(cable, 0x1c1c1e);
      }
    }
  }

  private plant(): void {
    const leaf = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide, envMapIntensity: 0.8 });
    this.sway(leaf);
    const wood = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, envMapIntensity: 0.6 });
    this.scatter(palmGeometry(), wood, this.palms);
    this.scatter(cypressGeometry(), wood, this.cypresses);
    this.scatter(foliage(170, 1.25, 0.95, 0.75, 0, 0.13, PINK, 3), leaf, this.bougainvillea);
    const plane = mergeGeometries([
      tinted(new THREE.CylinderGeometry(0.14, 0.24, 3.4, 7).translate(0, 1.7, 0), 0x6a5743),
      foliage(420, 2.5, 1.9, 2.5, 4.6, 0.22, GREEN, 8),
    ]);
    this.scatter(plane, leaf, this.trees);

    const metal = new THREE.MeshStandardMaterial({ color: 0x23272b, roughness: 0.45, metalness: 0.6 });
    const lamp = mergeGeometries(
      [
        new THREE.CylinderGeometry(0.06, 0.11, 7, 8).translate(0, 3.5, 0),
        new THREE.BoxGeometry(2, 0.07, 0.07).translate(0, 6.98, 0),
        new THREE.ConeGeometry(0.26, 0.24, 10).translate(-0.95, 6.98, 0),
        new THREE.ConeGeometry(0.26, 0.24, 10).translate(0.95, 6.98, 0),
      ].map((g) => g.toNonIndexed()),
    );
    this.scatter(lamp, metal, this.lamps);
    this.scatter(new THREE.BoxGeometry(0.09, 2.2, 0.09).translate(0, 1.1, 0), metal, this.posts);
    this.scatter(new THREE.BoxGeometry(1.9, 1.05, 0.8).translate(0, 0.525, 0), new THREE.MeshStandardMaterial({ roughness: 0.6 }), this.foam);
    this.scatter(trafficCarGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.3 }), this.parked);

    const bulbs = this.scatter(new THREE.SphereGeometry(0.1, 8, 6), createGlowMaterial(0xffb45a, 3.4), this.lanterns, false);
    bulbs.userData.effect = true;
    bulbs.layers.enable(1);

    const cloth = new THREE.MeshStandardMaterial({ map: flagTexture(), side: THREE.DoubleSide, roughness: 0.85 });
    this.sway(cloth, 0.22);
    this.scatter(new THREE.PlaneGeometry(1.35, 0.9, 5, 1).translate(0, -0.45, 0), cloth, this.flags);

    this.crowd = this.scatter(this.crowdNear, this.crowdMaterial(), this.people, false).children as THREE.InstancedMesh[];
  }

  /** Swaps distant spectators for a simpler figure. */
  private thin(eye: THREE.Vector3): void {
    for (const mesh of this.crowd) {
      const { center, radius } = mesh.boundingSphere!;
      mesh.geometry = eye.distanceTo(center) - radius > 45 ? this.crowdFar : this.crowdNear;
    }
  }

  private simplePerson(): THREE.BufferGeometry {
    return mergeGeometries([
      tinted(new THREE.BoxGeometry(0.36, 0.7, 0.24).translate(0, 1.12, 0), 0xffffff),
      tinted(new THREE.BoxGeometry(0.2, 0.24, 0.2).translate(0, 1.61, 0), 0x5e4232),
      tinted(new THREE.BoxGeometry(0.31, 0.78, 0.15).translate(0, 0.4, 0), 0x252a35),
      tinted(new THREE.BoxGeometry(0.09, 0.55, 0.1).translate(-0.26, 1.13, 0), 0xf2f2f2),
      tinted(new THREE.BoxGeometry(0.09, 0.55, 0.1).translate(0.26, 1.13, 0), 0xf2f2f2),
    ]);
  }

  private personGeometry(): THREE.BufferGeometry {
    const part = (g: THREE.BufferGeometry, hex: number) => tinted(g, hex);
    return mergeGeometries([
      part(new THREE.CapsuleGeometry(0.17, 0.42, 2, 7).scale(1.15, 1, 0.8).translate(0, 1.12, 0), 0xffffff),
      part(new THREE.SphereGeometry(0.115, 8, 6).translate(0, 1.6, 0), 0x9a6a48),
      part(new THREE.SphereGeometry(0.12, 8, 4, 0, 6.3, 0, 1.5).translate(0, 1.63, -0.012), 0x1a1310),
      part(new THREE.BoxGeometry(0.13, 0.78, 0.15).translate(-0.09, 0.4, 0), 0x252a35),
      part(new THREE.BoxGeometry(0.13, 0.78, 0.15).translate(0.09, 0.4, 0), 0x252a35),
      // Arms: the shader lifts them when the crowd cheers.
      part(new THREE.BoxGeometry(0.09, 0.55, 0.1).translate(-0.26, 1.13, 0), 0xf2f2f2),
      part(new THREE.BoxGeometry(0.09, 0.55, 0.1).translate(0.26, 1.13, 0), 0xf2f2f2),
    ]);
  }

  private crowdMaterial(): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.time;
      shader.uniforms.uCheer = this.excitement;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uCheer;')
        .replace(
          '#include <begin_vertex>',
          /* glsl */ `#include <begin_vertex>
{
  float id = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
  float keen = step(0.45 - 0.35 * uCheer, id);
  float beat = sin(uTime * (4.5 + 3.0 * id) + id * 40.0);
  if (abs(position.x) > 0.2 && position.y > 0.8) {
    float lift = keen * (0.5 + 0.5 * beat) * (0.45 + 0.55 * uCheer);
    float shoulder = 1.38;
    float a = lift * 2.8 * sign(position.x);
    vec2 q = vec2(position.x - 0.22 * sign(position.x), position.y - shoulder);
    transformed.x = 0.22 * sign(position.x) + q.x * cos(a) - q.y * sin(a);
    transformed.y = shoulder + q.x * sin(a) + q.y * cos(a);
  }
  transformed.y += keen * max(0.0, beat) * (0.03 + 0.12 * uCheer);
}`,
        );
    };
    return m;
  }

  private sway(m: THREE.MeshStandardMaterial, amount = 0.05): void {
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.time;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
{
  vec3 root = vec3(0.0);
  #ifdef USE_INSTANCING
    root = instanceMatrix[3].xyz;
  #endif
  float gust = sin(uTime * 3.1 + root.x * 0.7 + root.z * 0.4 + position.x * 2.2 + position.y * 1.4);
  transformed.z += ${amount.toFixed(3)} * gust * clamp(abs(position.y) + 0.2, 0.0, 1.4);
}`,
        );
    };
    m.customProgramCacheKey = () => `sway${amount}`;
  }

  /** One instanced mesh per stretch of road, so off-screen stretches cost nothing. */
  private scatter(geometry: THREE.BufferGeometry, material: THREE.Material, items: Item[], shadow = true): THREE.Group {
    const cells = new Map<string, Item[]>();
    for (const item of items) {
      const key = `${Math.floor(item.p.x / 150)},${Math.floor(item.p.z / 150)}`;
      const list = cells.get(key);
      if (list) list.push(item);
      else cells.set(key, [item]);
    }
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const group = new THREE.Group();
    for (const list of cells.values()) {
      const mesh = new THREE.InstancedMesh(geometry, material, list.length);
      list.forEach((item, i) => {
        dummy.position.copy(item.p);
        dummy.rotation.y = item.yaw;
        dummy.scale.setScalar(item.scale);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        if (item.color !== undefined) mesh.setColorAt(i, color.setHex(item.color));
      });
      mesh.castShadow = shadow;
      mesh.receiveShadow = shadow;
      if (material instanceof THREE.ShaderMaterial) mesh.layers.enable(1);
      mesh.computeBoundingSphere();
      group.add(mesh);
    }
    this.group.add(group);
    return group;
  }

  setLights(count: number): void {
    this.lights.forEach((m, i) => (m.uniforms.uIntensity.value = i < count ? 9 : 0.05));
  }

  /** `excitement` runs 0..1 and makes the crowd wave harder. */
  update(time: number, excitement: number, eye: THREE.Vector3): void {
    this.thin(eye);
    this.time.value = time;
    this.excitement.value = excitement;
  }
}
