import { clamp } from '../core/math';
import { circuit } from './circuit';
import { pursuitSteer, type CarPhysics, type DriverInput } from './CarPhysics';

/** Drives the full physics model round the racing line. Used after the flag, in attract mode and in tests. */
export function autopilot(car: CarPhysics, pace = 0.9): DriverInput {
  const v = car.forward;
  let limit = 200;
  for (let d = 0; d < 30 + v * 2; d += 4) {
    const corner = circuit.speed[circuit.indexAt(car.place.s + d)] * pace;
    limit = Math.min(limit, Math.sqrt(corner * corner + 2 * 24 * d));
  }
  return {
    throttle: v < limit ? 1 : 0,
    brake: v > limit + 0.5 ? clamp((v - limit) * 0.3, 0, 1) : 0,
    steer: clamp(pursuitSteer(car) / car.lock, -1, 1),
    ers: false,
    drs: false,
  };
}
