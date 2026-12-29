import { hash2 } from '../core/math';
import {
  avenueDistance,
  AVENUE,
  coniferDensity,
  cultivation,
  groveDensity,
  isKeptClear,
  onLandmarkPad,
  sunVisibility,
  terrainHeight,
  townDensity,
} from './heightfield';
import { SUN_DIRECTION } from '../environment/sun';

export const CHUNK_SIZE = 600;
/** Grid cells per chunk side at each level of detail. */
export const LOD_SEGMENTS = [96, 48, 24, 160] as const;
/** Extra-fine level for ground seen from a car. The flight game never asks for it. */
export const STREET_LOD = 3;
const SHADE_CELLS = 24;
const SKIRT_DEPTH = 45;

export interface ChunkRequest {
  cx: number;
  cz: number;
  lod: number;
  props: boolean;
}

export interface ChunkData extends ChunkRequest {
  positions: Float32Array;
  normals: Float32Array;
  /** Per vertex: grove, cultivation, town, sun visibility. */
  land: Float32Array;
  /** x, y, z, scale, rotation per olive tree, relative to the chunk corner. */
  trees: Float32Array;
  /** Cypress and pine, same layout as `trees`. */
  conifers: Float32Array;
  /** x, y, z, width, height, depth, rotation, roof kind per house, relative to the chunk corner. */
  houses: Float32Array;
  minY: number;
  maxY: number;
}

export const TREE_STRIDE = 5;
export const HOUSE_STRIDE = 8;
export const ROOF = { flat: 0, tiled: 1, domed: 2 } as const;

/** Vertices on the outer ring, in order, used to build the skirt that hides LOD cracks. */
function perimeter(n: number): number[] {
  const ring: number[] = [];
  const row = n + 1;
  for (let i = 0; i < n; i++) ring.push(i);
  for (let i = 0; i < n; i++) ring.push(i * row + n);
  for (let i = n; i > 0; i--) ring.push(n * row + i);
  for (let i = n; i > 0; i--) ring.push(i * row);
  return ring;
}

/** Index buffer shared by every chunk of one LOD. */
export function buildChunkIndex(n: number): Uint32Array {
  const row = n + 1;
  const out: number[] = [];
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * row + i;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      // Alternate the diagonal so slopes do not show a directional grain.
      if ((i + j) & 1) out.push(a, c, b, b, c, d);
      else out.push(a, c, d, a, d, b);
    }
  }
  const ring = perimeter(n);
  const base = row * row;
  for (let i = 0; i < ring.length; i++) {
    const k = (i + 1) % ring.length;
    out.push(ring[i], ring[k], base + i, ring[k], base + k, base + i);
  }
  return Uint32Array.from(out);
}

export function buildChunk(req: ChunkRequest): ChunkData {
  const n = LOD_SEGMENTS[req.lod];
  const row = n + 1;
  const step = CHUNK_SIZE / n;
  const ox = req.cx * CHUNK_SIZE;
  const oz = req.cz * CHUNK_SIZE;

  // Sample one extra ring so normals match across chunk borders.
  const pad = row + 2;
  const heights = new Float32Array(pad * pad);
  for (let j = 0; j < pad; j++) {
    for (let i = 0; i < pad; i++) heights[j * pad + i] = terrainHeight(ox + (i - 1) * step, oz + (j - 1) * step);
  }

  const shade = shadeGrid(ox, oz);
  const ring = perimeter(n);
  const count = row * row + ring.length;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);
  const land = new Float32Array(count * 4);
  let minY = Infinity;
  let maxY = -Infinity;

  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      const v = j * row + i;
      const p = (j + 1) * pad + i + 1;
      const y = heights[p];
      const nx = heights[p - 1] - heights[p + 1];
      const nz = heights[p - pad] - heights[p + pad];
      const inv = 1 / Math.hypot(nx, 2 * step, nz);
      const x = i * step;
      const z = j * step;
      positions.set([x, y, z], v * 3);
      normals.set([nx * inv, 2 * step * inv, nz * inv], v * 3);
      land.set(
        [
          groveDensity(ox + x, oz + z),
          cultivation(ox + x, oz + z),
          townDensity(ox + x, oz + z),
          sampleShade(shade, i / n, j / n),
        ],
        v * 4,
      );
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  ring.forEach((src, i) => {
    const v = row * row + i;
    positions.set([positions[src * 3], positions[src * 3 + 1] - SKIRT_DEPTH, positions[src * 3 + 2]], v * 3);
    normals.set(normals.subarray(src * 3, src * 3 + 3), v * 3);
    land.set(land.subarray(src * 4, src * 4 + 4), v * 4);
  });

  return {
    ...req,
    positions,
    normals,
    land,
    trees: req.props ? scatterTrees(req.cx, req.cz) : new Float32Array(),
    conifers: req.props ? scatterConifers(req.cx, req.cz) : new Float32Array(),
    houses: req.props ? scatterHouses(req.cx, req.cz) : new Float32Array(),
    minY: minY - SKIRT_DEPTH,
    maxY,
  };
}

/** Sun visibility on a coarse grid shared by all LODs, so shadows do not move when detail changes. */
function shadeGrid(ox: number, oz: number): Float32Array {
  const row = SHADE_CELLS + 1;
  const out = new Float32Array(row * row);
  for (let j = 0; j < row; j++) {
    for (let i = 0; i < row; i++) {
      const x = ox + (i / SHADE_CELLS) * CHUNK_SIZE;
      const z = oz + (j / SHADE_CELLS) * CHUNK_SIZE;
      out[j * row + i] = sunVisibility(x, terrainHeight(x, z), z, SUN_DIRECTION);
    }
  }
  return out;
}

function sampleShade(grid: Float32Array, u: number, v: number): number {
  const row = SHADE_CELLS + 1;
  const x = Math.min(u * SHADE_CELLS, SHADE_CELLS - 1e-4);
  const y = Math.min(v * SHADE_CELLS, SHADE_CELLS - 1e-4);
  const i = Math.floor(x);
  const j = Math.floor(y);
  const fx = x - i;
  const fy = y - j;
  const k = j * row + i;
  return (
    (grid[k] * (1 - fx) + grid[k + 1] * fx) * (1 - fy) + (grid[k + row] * (1 - fx) + grid[k + row + 1] * fx) * fy
  );
}

function slopeAt(x: number, z: number, y: number): number {
  return Math.hypot(terrainHeight(x + 4, z) - y, terrainHeight(x, z + 4) - y) / 4;
}

function scatterTrees(cx: number, cz: number): Float32Array {
  const cells = 36;
  const spacing = CHUNK_SIZE / cells;
  const out: number[] = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const gi = cx * cells + i;
      const gj = cz * cells + j;
      // Light jitter keeps the orchard rows readable.
      const lx = (i + 0.5 + 0.28 * (hash2(gi, gj, 21) - 0.5)) * spacing;
      const lz = (j + 0.5 + 0.28 * (hash2(gi, gj, 22) - 0.5)) * spacing;
      const x = cx * CHUNK_SIZE + lx;
      const z = cz * CHUNK_SIZE + lz;
      const grove = groveDensity(x, z);
      if (hash2(gi, gj, 23) > grove * 0.92 + 0.018) continue;
      if (townDensity(x, z) > 0.1 || onLandmarkPad(x, z) || isKeptClear(x, z, 24)) continue;
      const y = terrainHeight(x, z);
      if (slopeAt(x, z, y) > 0.55) continue;
      out.push(lx, y - 0.4, lz, 0.75 + 0.6 * hash2(gi, gj, 24), hash2(gi, gj, 25) * Math.PI * 2);
    }
  }
  return Float32Array.from(out);
}

function scatterConifers(cx: number, cz: number): Float32Array {
  const cells = 48;
  const spacing = CHUNK_SIZE / cells;
  const out: number[] = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const gi = cx * cells + i;
      const gj = cz * cells + j;
      const lx = (i + hash2(gi, gj, 41)) * spacing;
      const lz = (j + hash2(gi, gj, 42)) * spacing;
      const x = cx * CHUNK_SIZE + lx;
      const z = cz * CHUNK_SIZE + lz;
      if (hash2(gi, gj, 43) > coniferDensity(x, z)) continue;
      if (onLandmarkPad(x, z, 4) || avenueDistance(x, z) < AVENUE.halfWidth + 6 || isKeptClear(x, z, 20)) continue;
      const y = terrainHeight(x, z);
      if (slopeAt(x, z, y) > 0.9) continue;
      out.push(lx, y - 0.6, lz, 0.7 + 0.65 * hash2(gi, gj, 44), hash2(gi, gj, 45) * Math.PI * 2);
    }
  }
  return Float32Array.from(out);
}

function scatterHouses(cx: number, cz: number): Float32Array {
  const cells = 42;
  const spacing = CHUNK_SIZE / cells;
  const out: number[] = [];
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const gi = cx * cells + i;
      const gj = cz * cells + j;
      const lx = (i + 0.5 + 0.35 * (hash2(gi, gj, 31) - 0.5)) * spacing;
      const lz = (j + 0.5 + 0.35 * (hash2(gi, gj, 32) - 0.5)) * spacing;
      const x = cx * CHUNK_SIZE + lx;
      const z = cz * CHUNK_SIZE + lz;
      if (hash2(gi, gj, 33) > townDensity(x, z) * 0.88) continue;
      if (onLandmarkPad(x, z, 10) || avenueDistance(x, z) < AVENUE.halfWidth + 11 || isKeptClear(x, z, 42)) continue;
      // The west side of the avenue is a park.
      if (coniferDensity(x, z) > 0.3) continue;
      const y = terrainHeight(x, z);
      if (slopeAt(x, z, y) > 0.8) continue;
      const kind = hash2(gi, gj, 38);
      const storeys = 1 + Math.floor(hash2(gi, gj, 34) * 2.6);
      out.push(
        lx,
        y,
        lz,
        9 + 5 * hash2(gi, gj, 35),
        3.4 * storeys + 1,
        9 + 5 * hash2(gi, gj, 36),
        Math.floor(hash2(gi, gj, 37) * 4) * (Math.PI / 2) + 0.35 * Math.sin(x / 160 + z / 130),
        kind < 0.17 ? ROOF.tiled : kind < 0.2 ? ROOF.domed : ROOF.flat,
      );
    }
  }
  return Float32Array.from(out);
}

export const chunkTransferables = (d: ChunkData): ArrayBuffer[] =>
  [d.positions, d.normals, d.land, d.trees, d.conifers, d.houses].map((a) => a.buffer as ArrayBuffer);
