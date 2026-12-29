import { describe, expect, it } from 'vitest';
import { autopilot } from '../src/race/autopilot';
import { CAR_HALF_WIDTH, carveGround, circuit, START_S, STEP } from '../src/race/circuit';
import { CarPhysics, type CarContext } from '../src/race/CarPhysics';
import { formatTime, RaceDirector, type RaceEvent } from '../src/race/RaceDirector';
import { Rival, TEAMS } from '../src/race/Rivals';

const ctx: CarContext = { help: 0, tractionControl: true, drsAllowed: false, slipstream: 0, manual: false };

const drive = (car: CarPhysics, dt: number, pace?: number) => car.update(dt, autopilot(car, pace), ctx);

describe('circuit', () => {
  it('is a closed street circuit of realistic length', () => {
    expect(circuit.length).toBeGreaterThan(2800);
    expect(circuit.length).toBeLessThan(4500);
    const last = circuit.count - 1;
    expect(Math.hypot(circuit.x[0] - circuit.x[last], circuit.z[0] - circuit.z[last])).toBeLessThan(STEP * 1.5);
  });

  it('keeps gradients and corner radii drivable', () => {
    for (let i = 0; i < circuit.count; i++) {
      expect(Math.abs(Math.tan(circuit.slope[i]))).toBeLessThan(0.17);
      const inner = circuit.curvature[i] > 0 ? circuit.wallRight[i] : circuit.wallLeft[i];
      expect(1 / Math.abs(circuit.curvature[i])).toBeGreaterThan(inner + 4);
    }
  });

  it('never runs two parts of the lap into each other', () => {
    for (let i = 0; i < circuit.count; i += 4) {
      circuit.near(circuit.x[i], circuit.z[i], 34, (k) => {
        const along = Math.abs(circuit.gap((i / circuit.count) * circuit.length, (k / circuit.count) * circuit.length));
        expect(along).toBeLessThan(75);
      });
    }
  });

  it('keeps the racing line on the road and faster than the centre line would be', () => {
    for (let i = 0; i < circuit.count; i++) {
      expect(Math.abs(circuit.line[i])).toBeLessThan(circuit.halfWidth[i] - CAR_HALF_WIDTH + 0.1);
    }
    const bend = (a: Float64Array) => a.reduce((s, k) => s + k * k, 0);
    expect(bend(circuit.lineCurvature)).toBeLessThan(bend(circuit.curvature) * 0.85);
  });

  it('projects points back to where they were placed', () => {
    const p = { x: 0, y: 0, z: 0 };
    for (let s = 5; s < circuit.length; s += 97) {
      circuit.place(s, 3, p);
      const q = circuit.locate(p.x, p.z, 40)!;
      expect(Math.abs(circuit.gap(q.s, s))).toBeLessThan(1.2);
      expect(q.lat).toBeCloseTo(3, 0);
    }
  });
});

describe('ground under the road', () => {
  it('stays below the asphalt from wall to wall', () => {
    const p = { x: 0, y: 0, z: 0 };
    for (let i = 0; i < circuit.count; i += 3) {
      const s = (i / circuit.count) * circuit.length;
      for (const lat of [-circuit.wallLeft[i], -4, 0, 4, circuit.wallRight[i]]) {
        circuit.place(s, lat, p);
        const ground = carveGround(p.x, p.z, 200);
        expect(ground).toBeLessThan(p.y - 0.1);
        expect(ground).toBeGreaterThan(p.y - 2.5);
      }
    }
  });
});

describe('car physics', () => {
  it('launches, tops out near F1 street speeds and brakes hard', () => {
    const car = new CarPhysics();
    car.reset(circuit.length - 260, 0);
    let t = 0;
    while (car.forward < 100 / 3.6 && t < 10) {
      drive(car, 1 / 60);
      t += 1 / 60;
    }
    expect(t).toBeGreaterThan(1.4);
    expect(t).toBeLessThan(3.4);
  });

  it('completes clean laps at a competitive pace', () => {
    const car = new CarPhysics();
    car.reset(0, circuit.line[0]);
    let hits = 0;
    let time = 0;
    let distance = 0;
    let top = 0;
    const laps: number[] = [];
    let s = 0;
    let lapStart = 0;
    while (laps.length < 2 && time < 300) {
      drive(car, 1 / 60);
      hits += car.impacts.length;
      time += 1 / 60;
      distance += circuit.gap(s, car.place.s);
      s = car.place.s;
      top = Math.max(top, car.forward);
      if (distance > circuit.length * (laps.length + 1)) {
        laps.push(time - lapStart);
        lapStart = time;
      }
    }
    let ideal = 0;
    for (let i = 0; i < circuit.count; i++) ideal += circuit.length / circuit.count / circuit.speed[i];
    expect(hits).toBe(0);
    expect(laps[1]).toBeLessThan(ideal * 1.12);
  });

  it('gets round with only the throttle held when driving help is full', () => {
    const car = new CarPhysics();
    car.reset(0, 0);
    let hits = 0;
    let distance = 0;
    let s = 0;
    for (let t = 0; t < 140 && distance < circuit.length; t += 1 / 60) {
      car.update(1 / 60, { throttle: 1, brake: 0, steer: 0, ers: false, drs: false }, { ...ctx, help: 0.9 });
      hits += car.impacts.filter((i) => i.force > 3).length;
      distance += circuit.gap(s, car.place.s);
      s = car.place.s;
    }
    expect(distance).toBeGreaterThan(circuit.length);
    expect(hits).toBeLessThan(3);
  });

  it('never leaves the walls or blows up under random input', () => {
    const car = new CarPhysics();
    car.reset(0, 0);
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 6000; i++) {
      const flip = Math.floor(i / 40);
      car.update(1 / 60, { throttle: flip % 3 ? 1 : 0, brake: flip % 7 === 0 ? 1 : 0, steer: rnd() * 2 - 1 + Math.sin(flip), ers: true, drs: false }, { ...ctx, tractionControl: flip % 2 === 0 });
      expect(Number.isFinite(car.x + car.z + car.forward + car.yawRate)).toBe(true);
      expect(Math.abs(car.place.lat)).toBeLessThan(Math.max(circuit.wallLeft[car.place.index], circuit.wallRight[car.place.index]) + 0.5);
      expect(Math.abs(car.forward)).toBeLessThan(110);
    }
  });
});

describe('rivals and race control', () => {
  function race(pace: number, laps = 3) {
    const cars = TEAMS.map((team, i) => {
      const r = new Rival(i, team);
      r.reset(START_S - 10 - i * 8, i % 2 ? 2.6 : -2.6);
      return r;
    });
    const events: RaceEvent[] = [];
    const director = new RaceDirector('race', laps, cars.map((car, i) => ({ team: car.team, car, isPlayer: i === 9 })), (e) => events.push(e), () => 0.5);
    director.begin();
    let overlaps = 0;
    for (let t = 0; t < laps * 90 && !director.entrants.every((e) => e.finishTime); t += 1 / 60) {
      if (director.running) cars.forEach((c, i) => c.update(1 / 60, pace - i * 0.004, director.time, cars, director.time));
      director.update(1 / 60);
      for (const a of cars) for (const b of cars) {
        if (a.index < b.index && Math.abs(circuit.gap(a.s, b.s)) < 5 && Math.abs(a.lat - b.lat) < 1.6) overlaps++;
      }
    }
    return { director, events, overlaps };
  }

  it('runs a full race with sensible laps and few overlaps', () => {
    const { director, events, overlaps } = race(0.9);
    expect(director.entrants.every((e) => e.finishTime > 0)).toBe(true);
    const winner = director.order[0];
    expect(winner.bestLap).toBeGreaterThan(50);
    expect(winner.bestLap).toBeLessThan(70);
    expect(events.filter((e) => e.type === 'light').length).toBe(5);
    expect(events.filter((e) => e.type === 'finish').length).toBe(TEAMS.length);
    expect(overlaps).toBeLessThan(400);
  });

  it('keeps the order sorted by finish time', () => {
    const { director } = race(0.85, 2);
    const times = director.order.map((e) => e.finishTime);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(director.gapBetween(director.order[0], director.order[3])).toBeGreaterThan(0);
  });

  it('formats lap times', () => {
    expect(formatTime(71.2344)).toBe('1:11.234');
    expect(formatTime(59.9996)).toBe('1:00.000');
    expect(formatTime(Infinity)).toBe('--:--.---');
  });
});
