import { simplex } from './noise';

/** X coordinate of the valley axis at a given Z. The flight path runs toward -Z. */
export const valleyCenter = (z: number): number =>
  270 * Math.sin(z * 0.00085) + 130 * Math.sin(z * 0.0019 + 1.3) - 130 * Math.sin(1.3);

export const valleyHalfWidth = (z: number): number => 430 + 110 * simplex(z / 1300, 4.2);

/** Heading (yaw about +Y, 0 = facing -Z) that follows the valley at Z. */
export function valleyHeading(z: number): number {
  const slope = (valleyCenter(z - 20) - valleyCenter(z + 20)) / 40;
  return -Math.atan(slope);
}
