import { hash2 } from '../core/math';

const F2 = 0.5 * (Math.sqrt(3) - 1);
const G2 = (3 - Math.sqrt(3)) / 6;
const GRAD = [1, 1, -1, 1, 1, -1, -1, -1, 1, 0, -1, 0, 0, 1, 0, -1];

const PERM = buildPermutation(1881);

function buildPermutation(seed: number): Uint8Array {
  const base = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(hash2(i, 7, seed) * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  return Uint8Array.from({ length: 512 }, (_, i) => base[i & 255]);
}

function corner(gi: number, x: number, y: number): number {
  const t = 0.5 - x * x - y * y;
  if (t <= 0) return 0;
  const g = (gi & 7) << 1;
  return t * t * t * t * (GRAD[g] * x + GRAD[g + 1] * y);
}

/** 2D simplex noise in roughly [-1, 1]. */
export function simplex(x: number, y: number): number {
  const s = (x + y) * F2;
  const i = Math.floor(x + s);
  const j = Math.floor(y + s);
  const t = (i + j) * G2;
  const x0 = x - (i - t);
  const y0 = y - (j - t);
  const i1 = x0 > y0 ? 1 : 0;
  const j1 = 1 - i1;
  const ii = i & 255;
  const jj = j & 255;
  return (
    70 *
    (corner(PERM[ii + PERM[jj]], x0, y0) +
      corner(PERM[ii + i1 + PERM[jj + j1]], x0 - i1 + G2, y0 - j1 + G2) +
      corner(PERM[ii + 1 + PERM[jj + 1]], x0 - 1 + 2 * G2, y0 - 1 + 2 * G2))
  );
}

export function fbm(x: number, y: number, octaves: number): number {
  let sum = 0;
  let amp = 0.5;
  for (let o = 0; o < octaves; o++) {
    sum += amp * simplex(x, y);
    x = x * 2.03 + 17.1;
    y = y * 2.03 - 9.7;
    amp *= 0.5;
  }
  return sum;
}
