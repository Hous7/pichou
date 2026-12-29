import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { link } from '../src/race/CarGrid';
import { circuit } from '../src/race/circuit';
import { KERB_HEIGHT, kerbHeight, kerbStrength, roadHeight } from '../src/race/roadSurface';
import { Suspension } from '../src/race/Suspension';

const straight = { s: 60, lat: 0, angle: 0 };
const settle = (speed: number, gLong = 0, gLat = 0) => {
  const s = new Suspension();
  let heave = 0, pitch = 0, roll = 0;
  // Average over the bumps of a moving car.
  for (let i = 0; i < 600; i++) {
    s.update(1 / 120, { ...straight, s: 60 + (i * speed) / 1200 }, speed, gLong, gLat);
    if (i >= 300) { heave += s.heave / 300; pitch += s.pitch / 300; roll += s.roll / 300; }
  }
  return { heave, pitch, roll, load: s.load.reduce((a, b) => a + b) };
};

describe('road surface', () => {
  it('raises kerbs only outside the lane and at corners', () => {
    const k = kerbStrength.right.indexOf(Math.max(...kerbStrength.right));
    const s = (k / circuit.count) * circuit.length + 0.1;
    expect(kerbHeight(s, circuit.halfWidth[k] + 0.6)).toBeGreaterThan(KERB_HEIGHT * 0.8);
    expect(kerbHeight(s, circuit.halfWidth[k] - 0.5)).toBe(0);
    for (let i = 0; i < circuit.length; i += 3) expect(Math.abs(roadHeight(i, 0))).toBeLessThan(0.012);
  });
});

describe('suspension', () => {
  it('squats under downforce by 2 to 3 cm at top speed', () => {
    expect(Math.abs(settle(5).heave)).toBeLessThan(0.004);
    const fast = settle(85).heave;
    expect(fast).toBeLessThan(-0.015);
    expect(fast).toBeGreaterThan(-0.03);
  });

  it('dives under braking, squats under power and leans out of corners', () => {
    expect(settle(20, -40).pitch).toBeLessThan(-0.003);
    expect(settle(20, 12).pitch).toBeGreaterThan(0.0008);
    // A right turn accelerates the car to the right and lifts that side.
    expect(settle(20, 0, 30).roll).toBeGreaterThan(0.008);
    expect(settle(20, 0, -30).roll).toBeLessThan(-0.008);
  });

  it('lets one wheel climb a kerb, then settles without ringing', () => {
    const k = kerbStrength.right.indexOf(Math.max(...kerbStrength.right));
    const s = (k / circuit.count) * circuit.length;
    const car = new Suspension();
    const on = { s, lat: circuit.halfWidth[k] - 0.2, angle: 0 };
    let top = 0;
    for (let i = 0; i < 180; i++) {
      car.update(1 / 120, on, 10, 0, 0);
      top = Math.max(top, car.travel(1));
    }
    expect(car.hub[1]).toBeGreaterThan(car.hub[0] + 0.03);
    expect(top).toBeGreaterThan(0.01);
    for (let i = 0; i < 240; i++) car.update(1 / 120, straight, 0, 0, 0);
    expect(Math.abs(car.heave)).toBeLessThan(0.006);
    expect(car.load.reduce((a, b) => a + b)).toBeCloseTo(9.81, 0);
  });

  it('stays finite through a slow frame', () => {
    const car = new Suspension();
    for (let i = 0; i < 400; i++) car.update(0.1, { s: i * 7, lat: (i % 13) - 6, angle: 0.4 }, 90, i % 2 ? 60 : -60, i % 3 ? 50 : -50);
    for (const v of [car.heave, car.pitch, car.roll, ...car.hub]) expect(Math.abs(v)).toBeLessThan(0.3);
  });
});

describe('suspension arms', () => {
  it('span exactly from joint to joint', () => {
    const a = new THREE.Vector3(1, 2, 3);
    const b = new THREE.Vector3(0.3, 2.1, 3.4);
    const m = link(a, b, new THREE.Vector3(0, 1, 0), new THREE.Matrix4());
    expect(new THREE.Vector3(0, 0, 0).applyMatrix4(m).distanceTo(a)).toBeLessThan(1e-6);
    expect(new THREE.Vector3(0, 0, -1).applyMatrix4(m).distanceTo(b)).toBeLessThan(1e-6);
    expect(m.determinant()).toBeGreaterThan(0);
  });
});
