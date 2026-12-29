import { clamp, lerp, smoothstep, wrapAngle } from '../core/math';
import { siteById } from '../world/landmarkSites';

/**
 * The Le Kef street circuit as pure data: centre line, width, walls, racing
 * line and target speeds. Workers, physics, rivals, meshes and the minimap all
 * read this one description.
 *
 * Conventions: `s` is distance along the lap in metres, `lat` is metres to the
 * right of the centre line, and positive curvature bends right.
 */

const kasbah = siteById('kasbah');

/** Control points as [east, south, road height], in metres from the Kasbah. */
const CONTROL: readonly (readonly [number, number, number])[] = [
  // Avenue: start straight, running toward the setting sun.
  [-303, 250, 11], [-284, 30, 13], [-266, -190, 15], [-256, -296, 16],
  // Turn 1, then the sweep below Sidi Bou Makhlouf.
  [-213, -366, 16], [-130, -392, 14], [-44, -388, 13],
  // Souk chicane.
  [24, -412, 11], [82, -384, 10], [140, -356, 12],
  // East side climb to the hairpin.
  [182, -290, 17], [206, -210, 23], [243, -136, 29], [250, -46, 35], [240, 40, 41],
  [210, 96, 46], [168, 84, 50], [156, 18, 55], [164, -56, 61],
  // Under the Kasbah walls.
  [140, -120, 66], [72, -152, 70], [-10, -156, 73], [-88, -140, 73], [-146, -92, 71],
  [-164, -20, 69], [-152, 52, 68],
  // Down through the medina.
  [-108, 116, 66], [-40, 156, 61], [48, 166, 54], [124, 192, 46], [168, 246, 38], [150, 310, 29],
  [84, 336, 22], [10, 306, 18], [-64, 290, 16], [-122, 334, 14], [-132, 414, 12],
  // Last corner, back onto the avenue.
  [-164, 484, 12], [-226, 520, 12], [-294, 498, 12], [-319, 424, 11],
];

export const STEP = 2;
export const CAR_HALF_WIDTH = 0.95;

export const CAR = {
  /** Tyre friction. Downforce raises the load, and the grip with it. */
  mu: 1.75,
  gravity: 9.81,
  /** Downforce as acceleration per (m/s)^2. */
  downforce: 0.0038,
  drag: 0.00122,
  rolling: 0.25,
  /** Watts per kilogram. */
  power: 935,
  ersPower: 150,
  maxBrake: 50,
} as const;

export interface CircuitPoint {
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Radians, positive uphill. */
  slope: number;
  curvature: number;
  halfWidth: number;
  /** Lateral distance from the centre line to each wall, both positive. */
  wallLeft: number;
  wallRight: number;
  /** Lateral position of the racing line. */
  line: number;
  /** Target speed on the racing line, m/s. */
  speed: number;
}

export interface Projection {
  s: number;
  lat: number;
  index: number;
}

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
}

/** Circular Gaussian-like blur made of repeated box blurs. */
function smoothLoop(values: Float64Array, radius: number, passes = 3): void {
  const n = values.length;
  const src = new Float64Array(n);
  for (let p = 0; p < passes; p++) {
    src.set(values);
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += src[(i + n) % n];
    for (let i = 0; i < n; i++) {
      values[i] = sum / (2 * radius + 1);
      sum += src[(i + radius + 1) % n] - src[(i - radius + n) % n];
    }
  }
}

const CELL = 24;

export class Circuit {
  readonly count: number;
  readonly length: number;
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly z: Float64Array;
  /** Unit tangent. The right-hand normal is (-tz, tx). */
  readonly tx: Float64Array;
  readonly tz: Float64Array;
  readonly heading: Float64Array;
  readonly slope: Float64Array;
  readonly curvature: Float64Array;
  readonly halfWidth: Float64Array;
  readonly wallLeft: Float64Array;
  readonly wallRight: Float64Array;
  readonly line: Float64Array;
  readonly speed: Float64Array;
  readonly lineCurvature: Float64Array;
  private readonly grid = new Map<number, number[]>();

  constructor() {
    const dense: [number, number, number][] = [];
    const n = CONTROL.length;
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [-1, 0, 1, 2].map((k) => CONTROL[(i + k + n) % n]);
      for (let k = 0; k < 40; k++) {
        const t = k / 40;
        dense.push([0, 1, 2].map((q) => catmull(a[q], b[q], c[q], d[q], t)) as [number, number, number]);
      }
    }
    const lengths = [0];
    for (let i = 1; i <= dense.length; i++) {
      const p = dense[i - 1];
      const q = dense[i % dense.length];
      lengths.push(lengths[i - 1] + Math.hypot(q[0] - p[0], q[1] - p[1]));
    }
    const total = lengths[dense.length];
    this.count = Math.round(total / STEP);

    const make = () => new Float64Array(this.count);
    this.x = make();
    this.y = make();
    this.z = make();
    let j = 0;
    for (let i = 0; i < this.count; i++) {
      const at = (i / this.count) * total;
      while (lengths[j + 1] < at) j++;
      const t = (at - lengths[j]) / (lengths[j + 1] - lengths[j]);
      const p = dense[j];
      const q = dense[(j + 1) % dense.length];
      this.x[i] = lerp(p[0], q[0], t);
      this.z[i] = lerp(p[1], q[1], t);
      this.y[i] = lerp(p[2], q[2], t);
    }
    smoothLoop(this.x, 4);
    smoothLoop(this.z, 4);
    smoothLoop(this.y, 14);

    this.tx = make();
    this.tz = make();
    this.heading = make();
    this.slope = make();
    this.curvature = make();
    let length = 0;
    for (let i = 0; i < this.count; i++) {
      const a = this.wrap(i - 1);
      const b = this.wrap(i + 1);
      const dx = this.x[b] - this.x[a];
      const dz = this.z[b] - this.z[a];
      const d = Math.hypot(dx, dz);
      this.tx[i] = dx / d;
      this.tz[i] = dz / d;
      this.heading[i] = Math.atan2(-dx, -dz);
      this.slope[i] = Math.atan((this.y[b] - this.y[a]) / d);
      length += d / 2;
    }
    this.length = length;
    const step = length / this.count;
    for (let i = 0; i < this.count; i++) {
      this.curvature[i] = -wrapAngle(this.heading[this.wrap(i + 1)] - this.heading[this.wrap(i - 1)]) / (2 * step);
    }
    smoothLoop(this.curvature, 2);
    for (let i = 0; i < this.count; i++) {
      this.x[i] += kasbah.x;
      this.z[i] += kasbah.z;
    }

    this.halfWidth = make();
    this.wallLeft = make();
    this.wallRight = make();
    this.layWalls();
    this.line = make();
    this.lineCurvature = make();
    this.speed = make();
    this.solveRacingLine(step);
    this.solveSpeeds(step);

    for (let i = 0; i < this.count; i++) {
      const key = this.cellKey(this.x[i], this.z[i]);
      const list = this.grid.get(key);
      if (list) list.push(i);
      else this.grid.set(key, [i]);
    }
  }

  wrap(i: number): number {
    return ((i % this.count) + this.count) % this.count;
  }

  wrapS(s: number): number {
    return ((s % this.length) + this.length) % this.length;
  }

  /** Signed shortest distance along the lap from `a` to `b`. */
  gap(a: number, b: number): number {
    const d = this.wrapS(b - a);
    return d > this.length / 2 ? d - this.length : d;
  }

  indexAt(s: number): number {
    return Math.floor((this.wrapS(s) / this.length) * this.count) % this.count;
  }

  private layWalls(): void {
    for (let i = 0; i < this.count; i++) {
      const south = this.z[i] - kasbah.z;
      const avenue = this.x[i] - kasbah.x < -240 ? smoothstep(-300, -240, south) * smoothstep(470, 400, south) : 0;
      this.halfWidth[i] = 6.1 + 1.7 * avenue;
      // Escape room on the outside of tight corners.
      const k = this.curvature[i];
      const tight = smoothstep(1 / 75, 1 / 28, Math.abs(k));
      this.wallLeft[i] = this.halfWidth[i] + 1.5 + (k > 0 ? 4.2 * tight : 0);
      this.wallRight[i] = this.halfWidth[i] + 1.5 + (k < 0 ? 4.2 * tight : 0);
    }
    smoothLoop(this.halfWidth, 8);
    smoothLoop(this.wallLeft, 8);
    smoothLoop(this.wallRight, 8);
  }

  /** Bends the path as little as possible while staying between the white lines. */
  private solveRacingLine(step: number): void {
    const stride = 4;
    const m = Math.floor(this.count / stride);
    const off = new Float64Array(m);
    const px = new Float64Array(m);
    const pz = new Float64Array(m);
    const id = (i: number) => (((i % m) + m) % m) * stride;
    const w = (i: number) => ((i % m) + m) % m;
    for (let iter = 0; iter < 5000; iter++) {
      for (let i = 0; i < m; i++) {
        const k = id(i);
        px[i] = this.x[k] - this.tz[k] * off[i];
        pz[i] = this.z[k] + this.tx[k] * off[i];
      }
      for (let i = 0; i < m; i++) {
        const k = id(i);
        const bend = (p: Float64Array) => p[w(i - 2)] - 4 * p[w(i - 1)] + 6 * p[i] - 4 * p[w(i + 1)] + p[w(i + 2)];
        const pull = (bend(px) * -this.tz[k] + bend(pz) * this.tx[k]) / 16;
        const limit = this.halfWidth[k] - CAR_HALF_WIDTH - 0.25;
        off[i] = clamp(off[i] - pull * 0.95, -limit, limit);
      }
    }
    for (let i = 0; i < this.count; i++) {
      const at = i / stride;
      const a = Math.floor(at);
      this.line[i] = lerp(off[w(a)], off[w(a + 1)], at - a);
    }
    smoothLoop(this.line, 3);

    const lx = (i: number) => this.x[this.wrap(i)] - this.tz[this.wrap(i)] * this.line[this.wrap(i)];
    const lz = (i: number) => this.z[this.wrap(i)] + this.tx[this.wrap(i)] * this.line[this.wrap(i)];
    const reach = 3;
    for (let i = 0; i < this.count; i++) {
      const a = Math.atan2(lz(i) - lz(i - reach), lx(i) - lx(i - reach));
      const b = Math.atan2(lz(i + reach) - lz(i), lx(i + reach) - lx(i));
      this.lineCurvature[i] = wrapAngle(b - a) / (reach * step);
    }
    smoothLoop(this.lineCurvature, 2);
  }

  /** Corner limits from grip, then one pass each for traction and braking. */
  private solveSpeeds(step: number): void {
    const { mu, gravity, downforce, drag, rolling, power, maxBrake } = CAR;
    const usable = mu * 0.93;
    const top = 91;
    for (let i = 0; i < this.count; i++) {
      const k = Math.abs(this.lineCurvature[i]) + 1e-5;
      const room = k - usable * downforce;
      this.speed[i] = room <= 0 ? top : Math.min(top, Math.sqrt((usable * gravity) / room));
    }
    const spare = (v: number, i: number) => {
      const grip = usable * (gravity + downforce * v * v);
      const side = v * v * Math.abs(this.lineCurvature[i]);
      return Math.sqrt(Math.max(0, grip * grip - side * side));
    };
    for (let lap = 0; lap < 2; lap++) {
      for (let i = 0; i < this.count; i++) {
        const v = this.speed[i];
        const push = Math.min(power / Math.max(v, 8), spare(v, i) * 0.62);
        const net = push - drag * v * v - rolling - gravity * Math.sin(this.slope[i]);
        const next = this.wrap(i + 1);
        this.speed[next] = Math.min(this.speed[next], Math.sqrt(Math.max(9, v * v + 2 * net * step)));
      }
    }
    for (let lap = 0; lap < 2; lap++) {
      for (let i = this.count - 1; i >= 0; i--) {
        const next = this.wrap(i + 1);
        const v = this.speed[next];
        const net = Math.min(maxBrake, spare(v, i)) * 0.86 + drag * v * v + gravity * Math.sin(this.slope[i]);
        this.speed[i] = Math.min(this.speed[i], Math.sqrt(v * v + 2 * net * step));
      }
    }
  }

  /** Interpolated track data at distance `s`. */
  at(s: number, out: CircuitPoint = {} as CircuitPoint): CircuitPoint {
    const f = (this.wrapS(s) / this.length) * this.count;
    const i = Math.floor(f) % this.count;
    const j = this.wrap(i + 1);
    const t = f - Math.floor(f);
    out.x = lerp(this.x[i], this.x[j], t);
    out.y = lerp(this.y[i], this.y[j], t);
    out.z = lerp(this.z[i], this.z[j], t);
    out.heading = this.heading[i] + wrapAngle(this.heading[j] - this.heading[i]) * t;
    out.slope = lerp(this.slope[i], this.slope[j], t);
    out.curvature = lerp(this.curvature[i], this.curvature[j], t);
    out.halfWidth = lerp(this.halfWidth[i], this.halfWidth[j], t);
    out.wallLeft = lerp(this.wallLeft[i], this.wallLeft[j], t);
    out.wallRight = lerp(this.wallRight[i], this.wallRight[j], t);
    out.line = lerp(this.line[i], this.line[j], t);
    out.speed = lerp(this.speed[i], this.speed[j], t);
    return out;
  }

  /** World position of a point beside the centre line. */
  place(s: number, lat: number, out: { x: number; y: number; z: number }): void {
    const f = (this.wrapS(s) / this.length) * this.count;
    const i = Math.floor(f) % this.count;
    const j = this.wrap(i + 1);
    const t = f - Math.floor(f);
    const tx = lerp(this.tx[i], this.tx[j], t);
    const tz = lerp(this.tz[i], this.tz[j], t);
    out.x = lerp(this.x[i], this.x[j], t) - tz * lat;
    out.z = lerp(this.z[i], this.z[j], t) + tx * lat;
    out.y = lerp(this.y[i], this.y[j], t);
  }

  private refine(x: number, z: number, i: number): Projection {
    const dx = x - this.x[i];
    const dz = z - this.z[i];
    const along = dx * this.tx[i] + dz * this.tz[i];
    const lat = -dx * this.tz[i] + dz * this.tx[i];
    // Curved rows are narrower on the inside, so scale distance to match.
    const s = (i / this.count) * this.length + along / Math.max(0.4, 1 - this.curvature[i] * lat);
    return { s: this.wrapS(s), lat, index: i };
  }

  /** Projects a moving car, starting from where it was last seen. */
  project(x: number, z: number, hint: number): Projection {
    let best = this.wrap(hint);
    let bestD = Infinity;
    for (let k = -14; k <= 14; k++) {
      const i = this.wrap(hint + k);
      const d = (x - this.x[i]) ** 2 + (z - this.z[i]) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    return this.refine(x, z, best);
  }

  private cellKey(x: number, z: number): number {
    return Math.floor(x / CELL) * 73856 + Math.floor(z / CELL);
  }

  /** Calls `visit` for every sample whose cell is within `radius`. */
  near(x: number, z: number, radius: number, visit: (index: number, distance: number) => void): void {
    const r = Math.ceil(radius / CELL);
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let a = -r; a <= r; a++) {
      for (let b = -r; b <= r; b++) {
        const list = this.grid.get((cx + a) * 73856 + cz + b);
        if (!list) continue;
        for (const i of list) {
          const d = Math.hypot(x - this.x[i], z - this.z[i]);
          if (d < radius) visit(i, d);
        }
      }
    }
  }

  /** Nearest sample anywhere on the lap within `radius`, or undefined. */
  locate(x: number, z: number, radius: number): (Projection & { distance: number }) | undefined {
    let best = -1;
    let distance = Infinity;
    this.near(x, z, radius, (i, d) => {
      if (d < distance) {
        distance = d;
        best = i;
      }
    });
    return best < 0 ? undefined : { ...this.refine(x, z, best), distance };
  }
}

export const circuit = new Circuit();

/** Flat ground on each side of the centre line before the hillside takes over. */
const SHELF = 15;
const REACH = 66;

/** Cuts the road into the hillside and banks the ground back up to nature. */
export function carveGround(x: number, z: number, natural: number): number {
  if (Math.abs(x - kasbah.x) > 420 || Math.abs(z - kasbah.z) > 640) return natural;
  let weight = 0;
  let level = 0;
  let nearest = Infinity;
  circuit.near(x, z, REACH, (i, d) => {
    const w = 1 / (d + 0.6) ** 7;
    weight += w;
    level += w * circuit.y[i];
    if (d < nearest) nearest = d;
  });
  if (nearest === Infinity) return natural;
  // Sits just under the road mesh, which covers the join.
  const road = level / weight - 0.6;
  const keep = smoothstep(SHELF, REACH, nearest);
  return lerp(road, natural, keep);
}

/** True within `margin` metres of the centre line. Keeps scattered houses and trees off the road. */
export const nearCircuit = (x: number, z: number, margin: number): boolean =>
  Math.abs(x - kasbah.x) < 420 && Math.abs(z - kasbah.z) < 640 && circuit.locate(x, z, margin) !== undefined;

/** Straight where the rear wing may open, on the avenue. */
export const DRS_ZONE = (() => {
  const near = (dx: number, dz: number) => circuit.locate(kasbah.x + dx, kasbah.z + dz, 60)!.s;
  return { detect: near(-226, 520), start: near(-314, 390), end: near(-262, -236) };
})();

/** Start line, a third of the way down the avenue. */
export const START_S = circuit.locate(kasbah.x - 300, kasbah.z + 215, 60)!.s;

/** Lap distance measured from the start line. */
export const lapDistance = (s: number): number => circuit.wrapS(s - START_S);

export const CORNERS: readonly { name: string; s: number }[] = [
  ['Porte de Tunis', -213, -366],
  ['Sidi Bou Makhlouf', -44, -388],
  ['Souk chicane', 24, -412],
  ['The climb', 206, -210],
  ['Hairpin', 210, 96],
  ['Kasbah walls', -10, -156],
  ['Ramparts', -164, -20],
  ['Medina descent', 124, 192],
  ['Lower medina', 84, 336],
  ['Olive press', -122, 334],
  ['Avenue corner', -226, 520],
].map(([name, dx, dz]) => ({
  name: name as string,
  s: circuit.locate(kasbah.x + (dx as number), kasbah.z + (dz as number), 60)!.s,
}));
