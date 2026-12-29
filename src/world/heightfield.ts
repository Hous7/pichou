import { hash2, lerp, saturate, smoothstep } from '../core/math';
import { LANDMARK_SITES, siteById } from './landmarkSites';
import { fbm, simplex } from './noise';
import { valleyCenter, valleyHalfWidth } from './valley';

/**
 * Pure analytic description of the ground. Workers, physics, landmark placement
 * and tests all sample these same functions, so they always agree.
 */

/** Height of world Y = 0 above sea level. The Le Kef plain sits near 500 m. */
export const SEA_LEVEL_OFFSET = 520;

interface Mesa {
  x: number;
  z: number;
  radius: number;
  /** Absolute height of the flat summit. */
  top: number;
  seed: number;
}

const kasbah = siteById('kasbah');
const jugurtha = siteById('jugurtha');
const dyr = siteById('dyr');

const NAMED_MESAS: readonly Mesa[] = [
  { x: jugurtha.x, z: jugurtha.z, radius: 430, top: 455, seed: 3 },
  { x: dyr.x, z: dyr.z, radius: 620, top: 400, seed: 11 },
];

const MESA_CELL = 2900;
const MESA_REACH = 2.1;

/** Distance (m) from the axis of the seasonal stream, or oued, on the valley floor. */
export const ouedDistance = (x: number, z: number): number =>
  Math.abs(x - valleyCenter(z) + 150 - 95 * Math.sin(z / 230) - 40 * Math.sin(z / 97));

const terrace = (h: number, step: number, edge: number): number => {
  const k = h / step;
  const f = Math.floor(k);
  return (f + smoothstep(edge, 1, k - f)) * step;
};

function applyMesa(h: number, x: number, z: number, m: Mesa): number {
  const dx = x - m.x;
  const dz = z - m.z;
  const reach = m.radius * MESA_REACH;
  const d2 = dx * dx + dz * dz;
  if (d2 > reach * reach) return h;
  const wobble = 1 + 0.17 * simplex(dx / m.radius + m.seed, dz / m.radius) + 0.035 * simplex(x / 70, z / 70);
  const r = (Math.sqrt(d2) / m.radius) * wobble;
  const talus = smoothstep(1.85, 1.0, r);
  const gullies = 1 - 0.16 * Math.abs(simplex(x / 85, z / 85)) * (1 - smoothstep(1.04, 0.98, r));
  const cliff = smoothstep(1.035, 0.965, r);
  // Talus climbs to 58% of the summit, then the caprock rises as a near-vertical wall.
  const rise = m.top - h;
  const slope = h + rise * 0.58 * talus * talus * gullies;
  return lerp(slope, m.top + 2.5 * simplex(x / 140, z / 140), cliff);
}

function scatteredMesaHeight(h: number, x: number, z: number): number {
  const cx = Math.floor(x / MESA_CELL);
  const cz = Math.floor(z / MESA_CELL);
  for (let i = -1; i <= 1; i++) {
    for (let j = -1; j <= 1; j++) {
      const gx = cx + i;
      const gz = cz + j;
      if (hash2(gx, gz, 1) > 0.62) continue;
      const mx = (gx + 0.2 + 0.6 * hash2(gx, gz, 2)) * MESA_CELL;
      const mz = (gz + 0.2 + 0.6 * hash2(gx, gz, 3)) * MESA_CELL;
      const radius = 210 + 260 * hash2(gx, gz, 4);
      const reach = radius * MESA_REACH;
      if (Math.abs(x - mx) > reach || Math.abs(z - mz) > reach) continue;
      if (Math.abs(mx - valleyCenter(mz)) < 620 + radius) continue;
      if (NAMED_MESAS.some((m) => Math.hypot(mx - m.x, mz - m.z) < reach + m.radius * 1.4)) continue;
      h = applyMesa(h, x, z, { x: mx, z: mz, radius, top: 300 + 120 * hash2(gx, gz, 5), seed: gx * 7 + gz });
    }
  }
  return h;
}

function naturalHeight(x: number, z: number): number {
  const d = Math.abs(x - valleyCenter(z));
  const w = valleyHalfWidth(z);
  const wall = smoothstep(w, w + 1150, d);

  let h = 16 * fbm(x / 520, z / 520, 3) + 12;
  h += wall * (165 + 70 * fbm(x / 640 + 9, z / 640, 3));

  // Farmed terraces on the lower slopes.
  const terraced = smoothstep(0.015, 0.08, wall) * smoothstep(0.75, 0.45, wall);
  if (terraced > 0) h = lerp(h, terrace(h, 11, 0.68), terraced * 0.9);

  // Tilted limestone ridges running along the valley, broken into steps by the strata.
  const ridgeMask = smoothstep(w + 380, w + 950, d);
  if (ridgeMask > 0) {
    const n = simplex(x / 780 + 0.3 * simplex(z / 900, 2), z / 2100);
    const crest = Math.pow(1 - Math.abs(n), 3.2) * (0.65 + 0.35 * simplex(x / 500, z / 700));
    const ridge = crest * 235 + 22 * fbm(x / 130, z / 130, 3) * crest;
    h += ridgeMask * lerp(ridge, terrace(Math.max(ridge, 0), 38, 0.62), 0.6);
  }

  h = scatteredMesaHeight(h, x, z);
  for (const m of NAMED_MESAS) h = applyMesa(h, x, z, m);

  const o = ouedDistance(x, z);
  if (o < 60) h -= 7 * Math.exp(-(o * o) / 420);
  return h;
}

const PADS = LANDMARK_SITES.filter((s) => s.pad > 0).map((s) => ({
  ...s,
  level: naturalHeight(s.x, s.z) + s.raise,
}));

export type GroundModifier = (x: number, z: number, height: number) => number;
let groundModifier: GroundModifier | undefined;

/**
 * Lets another game mode reshape the ground, e.g. to cut a road into the hill.
 * Install it in every thread that samples terrain, before the first sample.
 */
export function installGroundModifier(modifier: GroundModifier): void {
  groundModifier = modifier;
}

export type KeepOut = (x: number, z: number, margin: number) => boolean;
let keepOut: KeepOut | undefined;

/** Reserves ground, e.g. a race circuit, that scattered houses and trees must avoid. */
export function installKeepOut(test: KeepOut): void {
  keepOut = test;
}
export const isKeptClear = (x: number, z: number, margin: number): boolean => keepOut?.(x, z, margin) ?? false;

/** Ground height in metres at a world position. */
export function terrainHeight(x: number, z: number): number {
  const h = baseHeight(x, z);
  return groundModifier ? groundModifier(x, z, h) : h;
}

function baseHeight(x: number, z: number): number {
  let h = naturalHeight(x, z);
  for (const p of PADS) {
    const dx = x - p.x;
    const dz = z - p.z;
    if (Math.abs(dx) > p.falloff || Math.abs(dz) > p.falloff) continue;
    const r = Math.sqrt(dx * dx + dz * dz);
    if (r >= p.falloff) continue;
    const k = smoothstep(p.falloff, p.pad, r);
    let bank = lerp(h, p.level, k);
    // Raised sites get rocky ledges and gullies instead of a smooth mound.
    const rough = Math.min(1, p.raise / 60) * 4 * k * (1 - k);
    if (rough > 0.01) {
      const worn = bank + 16 * simplex(x / 75, z / 75) * rough + 5 * simplex(x / 24, z / 24) * rough;
      bank = lerp(bank, terrace(worn, 9, 0.6), rough);
    }
    h = bank;
  }
  return h;
}

/** 0..1 density of the old city, wrapped around the foot of the Kasbah. */
export function townDensity(x: number, z: number): number {
  const dx = (x - kasbah.x + 40) / 520;
  const dz = (z - kasbah.z + 60) / 640;
  const r = Math.sqrt(dx * dx + dz * dz) + 0.16 * simplex(x / 210, z / 210);
  return smoothstep(1, 0.72, r);
}

/** The palm-lined main avenue at the foot of the old city, as a straight segment. */
export const AVENUE = {
  ax: kasbah.x - 330,
  az: kasbah.z + 580,
  bx: kasbah.x - 235,
  bz: kasbah.z - 560,
  halfWidth: 11,
} as const;

/** Distance (m) from the avenue centre line. */
export function avenueDistance(x: number, z: number): number {
  const dx = AVENUE.bx - AVENUE.ax;
  const dz = AVENUE.bz - AVENUE.az;
  const t = saturate(((x - AVENUE.ax) * dx + (z - AVENUE.az) * dz) / (dx * dx + dz * dz));
  return Math.hypot(x - AVENUE.ax - dx * t, z - AVENUE.az - dz * t);
}

/** 0..1 chance of a cypress or pine: thick on the Kasbah spur and in the park beside the avenue. */
export function coniferDensity(x: number, z: number): number {
  const spur = Math.hypot(x - kasbah.x, z - kasbah.z);
  const onSpur = smoothstep(230, 130, spur) * 0.24;
  const park = x < kasbah.x - 290 ? smoothstep(75, 45, avenueDistance(x, z)) * 0.8 : 0;
  return Math.max(onSpur, park, townDensity(x, z) * 0.045, cultivation(x, z) < 0.5 ? smoothstep(0.35, 0.7, simplex(x / 420, z / 420 + 77)) * 0.3 : 0);
}

/** 0..1 where the land is farmed: valley floor and lower terraces. */
export function cultivation(x: number, z: number): number {
  const w = valleyHalfWidth(z);
  return smoothstep(w + 520, w + 180, Math.abs(x - valleyCenter(z)));
}

/** 0..1 olive grove cover. */
export function groveDensity(x: number, z: number): number {
  const n = simplex(x / 340 + 31, z / 340) + 0.35 * simplex(x / 120, z / 120 + 5);
  return smoothstep(0.02, 0.3, n) * cultivation(x, z) * smoothstep(22, 40, ouedDistance(x, z));
}

/** True on ground reserved for a landmark. */
export const onLandmarkPad = (x: number, z: number, margin = 12): boolean =>
  PADS.some((p) => Math.hypot(x - p.x, z - p.z) < p.pad + margin);

/**
 * Fraction of the sun disc visible from a point, found by marching the height
 * field toward the sun. This gives long mountain shadows at any distance.
 */
export function sunVisibility(x: number, y: number, z: number, sun: { x: number; y: number; z: number }): number {
  const flat = Math.hypot(sun.x, sun.z);
  const dirX = sun.x / flat;
  const dirZ = sun.z / flat;
  const rise = sun.y / flat;
  let visible = 1;
  for (let t = 40; t < 3200; t *= 1.2) {
    const clearance = y + 3 + rise * t - terrainHeight(x + dirX * t, z + dirZ * t);
    visible = Math.min(visible, saturate(0.5 + clearance / (t * 0.045)));
    if (visible === 0) return 0;
  }
  return visible;
}
