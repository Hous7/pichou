/**
 * Golden hour sun: low, ahead of the initial flight path (-Z) and a little to
 * the right, so ridges throw shadows across the valley instead of along it.
 */
const ELEVATION = (13.5 * Math.PI) / 180;
const AZIMUTH = (20 * Math.PI) / 180;

/** Unit vector pointing from the ground toward the sun. */
export const SUN_DIRECTION = {
  x: Math.sin(AZIMUTH) * Math.cos(ELEVATION),
  y: Math.sin(ELEVATION),
  z: -Math.cos(AZIMUTH) * Math.cos(ELEVATION),
} as const;
