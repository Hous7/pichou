import { clamp, hash2, smoothstep } from '../core/math';
import { circuit, CORNERS } from './circuit';

/**
 * Height of the road above its smooth centre plane: kerbs, paving and bumps.
 * The mesh, the suspension and the rumble effects all read it.
 */

const corner = (name: string) => CORNERS.find((c) => c.name === name)!.s;
/** Stretch of the lap paved in stone. */
export const MEDINA = { from: corner('Medina descent') - 95, to: corner('Lower medina') + 150 };

/** Cross-section of a kerb: metres outside the lane edge, and share of full height. */
export const KERB_PROFILE = [
  { out: 0.06, lift: 0 },
  { out: 0.36, lift: 1 },
  { out: 0.91, lift: 1.15 },
  { out: 1.11, lift: 0 },
] as const;
export const KERB_HEIGHT = 0.055;

/** Kerbs stand inside corners and where cars run wide on exit. 0..1 for each circuit point. */
export const kerbStrength: { left: Float32Array; right: Float32Array } = { left: build(-1), right: build(1) };

function build(side: number): Float32Array {
  const n = circuit.count;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const lat = circuit.line[i] * side;
    if (lat > circuit.halfWidth[i] - 2.4 && Math.abs(circuit.lineCurvature[i]) + Math.abs(circuit.curvature[i]) > 0.006) {
      for (let d = -7; d <= 7; d++) {
        const k = circuit.wrap(i + d);
        out[k] = Math.max(out[k], 1 - Math.abs(d) / 8);
      }
    }
  }
  return out;
}

/** Smooth noise along the lap for one wheel track, -1..1. */
function ripple(s: number, track: number, length: number): number {
  const u = s / length;
  const i = Math.floor(u);
  const f = u - i;
  const k = f * f * (3 - 2 * f);
  return (hash2(i, track) * (1 - k) + hash2(i + 1, track) * k) * 2 - 1;
}

/** Height of a kerb under one wheel, metres. */
export function kerbHeight(s: number, lat: number): number {
  const i = circuit.indexAt(s);
  const strength = (lat < 0 ? kerbStrength.left : kerbStrength.right)[i];
  if (strength < 0.02) return 0;
  const out = Math.abs(lat) - circuit.halfWidth[i];
  for (let k = 0; k < KERB_PROFILE.length - 1; k++) {
    const a = KERB_PROFILE[k];
    const b = KERB_PROFILE[k + 1];
    if (out < a.out || out > b.out) continue;
    const lift = a.lift + ((b.lift - a.lift) * (out - a.out)) / (b.out - a.out);
    // Painted blocks are 1.2 m long, with a lip where they meet.
    const lip = 0.008 * Math.max(0, Math.sin((s / 1.2) * Math.PI * 2));
    return strength * KERB_HEIGHT * lift + strength * lip;
  }
  return 0;
}

/** Road height under a wheel, relative to the plane through the centre line. */
export function roadHeight(s: number, lat: number): number {
  const at = circuit.wrapS(s);
  const track = Math.round(lat * 1.5);
  const paved = smoothstep(MEDINA.from, MEDINA.from + 5, at) * smoothstep(MEDINA.to, MEDINA.to - 5, at);
  const bumps = 0.0035 * ripple(at, track, 7.3) + 0.0013 * ripple(at, track + 60, 1.3) + paved * 0.003 * ripple(at, track + 120, 0.42);
  // Outside the painted lane the surface is broken.
  const rough = clamp(Math.abs(lat) - circuit.halfWidth[circuit.indexAt(at)] - 1, 0, 1) * 0.008 * ripple(at, track + 180, 0.6);
  return bumps + rough + kerbHeight(at, lat);
}
