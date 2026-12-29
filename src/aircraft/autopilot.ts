import * as THREE from 'three';
import { clamp, wrapAngle } from '../core/math';
import type { FlightInput, FlightState } from './FlightModel';

type Ground = (x: number, z: number) => number;

/** Stick input that flies toward a point and keeps clear of the terrain. Used on the menu, in the film and in tests. */
export function steerToward(f: FlightState, point: THREE.Vector3, ground: Ground, clearance = 80): FlightInput {
  const dx = point.x - f.position.x;
  const dz = point.z - f.position.z;
  const error = wrapAngle(Math.atan2(-dx, -dz) - f.heading);
  let climb = Math.atan2(point.y - f.position.y, Math.hypot(dx, dz));
  for (const ahead of [120, 300, 520]) {
    const floor = ground(f.position.x + f.forward.x * ahead, f.position.z + f.forward.z * ahead) + clearance;
    climb = Math.max(climb, Math.atan2(floor - f.position.y, ahead));
  }
  return {
    roll: clamp(error * 2.6, -1, 1),
    pitch: clamp((clamp(climb, -0.8, 0.95) - f.pitch) * 4, -1, 1),
    boost: false,
  };
}
