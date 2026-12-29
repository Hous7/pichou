import { Mesh, Object3D, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { steerToward } from '../src/aircraft/autopilot';
import { FlightModel } from '../src/aircraft/FlightModel';
import { Combat, FLARES, MISSILES, type Level } from '../src/combat/Combat';
import { Mission, WAVES } from '../src/combat/Mission';
import { leadPoint, LockOn, segmentDistance, turnToward } from '../src/combat/targeting';
import { EffectsSystem } from '../src/effects/EffectsSystem';
import { terrainHeight } from '../src/world/heightfield';
import { LANDMARK_SITES } from '../src/world/landmarkSites';
import { valleyCenter } from '../src/world/valley';

const DT = 1 / 30;
const kasbah = LANDMARK_SITES.find((s) => s.id === 'kasbah')!;

/** Repeatable random numbers. */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

function world(seed = 1) {
  const flight = new FlightModel();
  const spawn = () => flight.reset(new Vector3(valleyCenter(0), terrainHeight(valleyCenter(0), 0) + 200, 0), 0);
  spawn();
  const log: string[] = [];
  let lost = false;
  const combat = new Combat(
    {
      flight,
      effects: new EffectsSystem(new Object3D()),
      ground: terrainHeight,
      blocked: (p) => p.y < terrainHeight(p.x, p.z),
      city: new Vector3(kasbah.x, terrainHeight(kasbah.x, kasbah.z) + 12, kasbah.z),
      models: { raider: new Object3D(), missile: new Mesh() },
      random: seeded(seed),
    },
    {
      mission: (e) => log.push(e.type),
      kill: () => log.push('kill'),
      hurt: () => log.push('hurt'),
      destroyed: () => (lost = true),
      explode: () => {},
      sound: () => {},
    },
  );
  /** A pilot of moderate skill, or one who does nothing but circle. */
  const play = (seconds: number, pilot: 'fighter' | 'tourist') => {
    let flareWait = 0;
    let shotWait = 0;
    for (let t = 0; t < seconds && combat.mission.running; t += DT) {
      const target = combat.lock.target;
      const a = t * 0.12;
      const point = pilot === 'fighter' && target
        ? combat.lead
        : new Vector3(kasbah.x + Math.cos(a) * 3400, 500, kasbah.z + Math.sin(a) * 3400);
      flight.update(steerToward(flight, point, terrainHeight), DT);
      const range = target ? target.position.distanceTo(flight.position) : Infinity;
      const off = target ? combat.lead.clone().sub(flight.position).angleTo(flight.forward) : 9;
      combat.shoot(DT, pilot === 'fighter' && range < 700 && off < 0.09);
      shotWait -= DT;
      flareWait -= DT;
      if (pilot === 'fighter' && combat.lock.progress >= 1 && shotWait <= 0) {
        combat.launch();
        shotWait = 3;
      }
      const threat = combat.ordnance.threat(flight.position);
      if (pilot === 'fighter' && threat && flareWait <= 0 && threat.position.distanceTo(flight.position) < 500) {
        combat.dropFlares();
        flareWait = 1.5;
      }
      combat.update(DT);
      if (lost) {
        lost = false;
        combat.mission.loseAircraft();
        combat.shield = 3;
        spawn();
      }
    }
  };
  return { combat, flight, log, play };
}

describe('targeting', () => {
  it('leads a crossing target so shot and target meet', () => {
    const target = new Vector3(0, 0, -600);
    const velocity = new Vector3(110, 0, 0);
    const lead = leadPoint(new Vector3(), target, velocity, 900, new Vector3());
    const time = lead.length() / 900;
    expect(lead.distanceTo(target.clone().addScaledVector(velocity, time))).toBeLessThan(0.01);
    expect(time).toBeGreaterThan(0.5);
  });

  it('turns by no more than the limit, even toward the opposite direction', () => {
    const d = new Vector3(0, 0, -1);
    turnToward(d, new Vector3(0, 0, 1), 0.2);
    expect(d.angleTo(new Vector3(0, 0, -1))).toBeCloseTo(0.2, 3);
  });

  it('measures distance to a shot path, not to its ends', () => {
    expect(segmentDistance(new Vector3(0, 3, 0), new Vector3(-20, 0, 0), new Vector3(20, 0, 0))).toBeCloseTo(3);
  });

  it('locks in front of the nose and drops the lock behind it', () => {
    const lock = new LockOn();
    const target = { position: new Vector3(0, 0, -900), velocity: new Vector3(), alive: true };
    const ahead = new Vector3(0, 0, -1);
    for (let i = 0; i < 40; i++) lock.update(DT, new Vector3(), ahead, [target]);
    expect(lock.progress).toBe(1);
    for (let i = 0; i < 40; i++) lock.update(DT, new Vector3(), ahead.clone().negate(), [target]);
    expect(lock.progress).toBe(0);
  });
});

describe('mission rules', () => {
  it('scores quick kills higher and ends after the last wave', () => {
    const events: string[] = [];
    const m = new Mission((e) => events.push(e.type));
    m.start();
    for (let w = 0; w < WAVES.length; w++) {
      for (let i = 0; i < 5 * 30; i++) m.update(DT, 1);
      if (w === 0) {
        expect(m.kill(false)).toBe(100);
        expect(m.kill(false)).toBe(200);
      }
      m.update(DT, 0);
    }
    expect(m.phase).toBe('won');
    expect(events.filter((e) => e === 'cleared')).toHaveLength(WAVES.length);
  });

  it('is lost with the city or with the last aircraft', () => {
    const city = new Mission(() => {});
    city.start();
    city.strike(100);
    expect(city.phase).toBe('lost');
    const pilot = new Mission(() => {});
    pilot.start();
    for (let i = 0; i < 3; i++) pilot.loseAircraft();
    expect(pilot.phase).toBe('lost');
  });
});

describe('combat', () => {
  it('kills a raider ahead with a locked missile', () => {
    const { combat, flight, log } = world();
    combat.start('cadet');
    while (!combat.enemies) combat.update(DT);
    const r = combat.raiders[0];
    r.position.copy(flight.position).addScaledVector(flight.forward, 700);
    for (let i = 0; i < 40; i++) combat.lock.update(DT, flight.position, flight.forward, [r]);
    expect(combat.launch()).toBe(true);
    for (let i = 0; i < 6 * 30 && !log.includes('kill'); i++) combat.update(DT);
    expect(log).toContain('kill');
    expect(combat.missiles).toBeGreaterThanOrEqual(MISSILES - 1);
  });

  it('shakes off a missile with flares', () => {
    const { combat, flight } = world();
    combat.ordnance.fireFrom(new Vector3(0, 60, 600).add(flight.position), new Vector3(0, 0, -100), combat.player);
    expect(combat.ordnance.threat(flight.position)).toBeDefined();
    combat.dropFlares();
    expect(combat.ordnance.threat(flight.position)).toBeUndefined();
    expect(combat.flares).toBe(FLARES - 1);
  });

  it('jams a cannon that fires without a pause, then clears it', () => {
    const { combat } = world();
    for (let i = 0; i < 30 * 6; i++) combat.shoot(DT, true);
    let jammed = false;
    for (let i = 0; i < 90; i++) {
      combat.shoot(DT, true);
      jammed ||= combat.jammed;
    }
    expect(jammed).toBe(true);
    for (let i = 0; i < 90; i++) combat.shoot(DT, false);
    expect(combat.jammed).toBe(false);
  });

  it('keeps raiders out of the ground', () => {
    const { combat } = world(4);
    combat.start('cadet');
    let lowest = Infinity;
    for (let i = 0; i < 30 * 60; i++) {
      combat.update(DT);
      combat.shield = 1;
      for (const r of combat.raiders) lowest = Math.min(lowest, r.position.y - terrainHeight(r.position.x, r.position.z));
    }
    expect(lowest).toBeGreaterThan(20);
  });

  it.each<[Level, number]>([['cadet', 1], ['cadet', 2], ['veteran', 3]])('lets a steady pilot win on %s (seed %i)', (level, seed) => {
    const { combat, play } = world(seed);
    combat.start(level);
    play(600, 'fighter');
    const m = combat.mission;
    expect(m.phase).toBe('won');
    expect(m.time).toBeGreaterThan(90);
  });

  it('falls if nobody defends it', () => {
    const { combat, play } = world(5);
    combat.start('veteran');
    // The tourist never clears wave one, so send the strikers straight away.
    combat.mission.wave = 1;
    play(600, 'tourist');
    expect(combat.mission.phase).toBe('lost');
  });
});
