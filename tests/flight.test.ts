import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { BOOST_SPEED, CRUISE_SPEED, FlightModel, type FlightInput } from '../src/aircraft/FlightModel';
import { CHASE, ChaseCamera } from '../src/camera/ChaseCamera';

const fly = (f: FlightModel, input: Partial<FlightInput>, seconds: number, each?: (dt: number) => void) => {
  const dt = 1 / 60;
  for (let t = 0; t < seconds; t += dt) {
    f.update({ pitch: 0, roll: 0, boost: false, ...input }, dt);
    each?.(dt);
  }
};

const start = () => {
  const f = new FlightModel();
  f.reset(new Vector3(0, 300, 0), 0);
  return f;
};

describe('flight model', () => {
  it('flies toward -Z at cruise speed', () => {
    const f = start();
    fly(f, {}, 2);
    expect(f.position.z).toBeCloseTo(-CRUISE_SPEED * 2, -1);
    expect(Math.abs(f.position.x)).toBeLessThan(0.01);
  });

  it('turns right when banked right, then levels out', () => {
    const f = start();
    fly(f, { roll: -1 }, 2);
    expect(f.roll).toBeLessThan(-1);
    expect(f.position.x).toBeGreaterThan(20);
    fly(f, {}, 4);
    expect(Math.abs(f.roll)).toBeLessThan(0.01);
  });

  it('climbs on positive pitch and stays under the ceiling', () => {
    const f = start();
    fly(f, { pitch: 1 }, 3);
    expect(f.position.y).toBeGreaterThan(400);
    fly(f, { pitch: 1, boost: true }, 40);
    expect(f.position.y).toBeLessThan(1500);
  });

  it('reaches boost speed and returns to cruise', () => {
    const f = start();
    fly(f, { boost: true }, 6);
    expect(f.speed).toBeGreaterThan(BOOST_SPEED * 0.97);
    expect(f.speedFactor).toBeGreaterThan(0.95);
    fly(f, {}, 9);
    expect(f.speed).toBeLessThan(CRUISE_SPEED * 1.05);
  });
});

describe('chase camera', () => {
  const rig = (f: FlightModel) => {
    const c = new ChaseCamera(() => -1e3);
    c.shakeEnabled = false;
    c.snap(f);
    return c;
  };

  it('banks at half the aircraft roll in a sustained turn', () => {
    const f = start();
    const c = rig(f);
    fly(f, { roll: 1 }, 5, (dt) => c.update(f, f.speedFactor, dt));
    expect(c.bank / f.roll).toBeCloseTo(0.5, 2);
  });

  it('widens the field of view with airspeed', () => {
    const f = start();
    const c = rig(f);
    expect(c.camera.fov).toBeCloseTo(CHASE.fov[0]);
    fly(f, { boost: true }, 8, (dt) => c.update(f, f.speedFactor, dt));
    expect(c.camera.fov).toBeGreaterThan(CHASE.fov[1] - 3);
  });

  it('keeps the aircraft at a bounded distance during boosted turns', () => {
    const f = start();
    const c = rig(f);
    fly(f, { roll: 1, boost: true }, 6, (dt) => {
      c.update(f, f.speedFactor, dt);
      expect(c.camera.position.distanceTo(f.position)).toBeLessThan(CHASE.distance[1] + 5);
    });
  });
});
