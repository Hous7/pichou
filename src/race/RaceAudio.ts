import { Score } from '../audio/Score';
import { Stage, type Loop } from '../audio/Stage';
import { clamp, saturate } from '../core/math';
import { MAX_RPM } from './CarPhysics';

export interface EngineSound {
  rpm: number;
  throttle: number;
  speed: number;
  slide: number;
  rumble: number;
  ers: boolean;
  /** 0..1 closeness to the grandstands. */
  crowd: number;
  /** The camera sits in the driver's helmet. */
  cockpit: boolean;
  /** 0..1, from a lone lap to a fight for the win. */
  heat: number;
}

export interface PassingCar {
  id: number;
  /** Metres, and -1..1 left to right as seen by the camera. */
  distance: number;
  pan: number;
  /** Closing speed, m/s. */
  closing: number;
  speed: number;
}

export type RaceScene = 'menu' | 'grid' | 'lights' | 'race' | 'after';
export type RaceCue = 'gain' | 'lost' | 'record' | 'final' | 'win' | 'finish';

/** Engine speeds of the recorded notes, see sound/effects.py. */
const NOTES = [4200, 6400, 8800, 11600] as const;
const LOOPS = ['turbo', 'skid', 'road', 'wind', 'kerb', 'crowd', 'scrape'] as const;
type LoopName = (typeof LOOPS)[number];
const RIVAL_VOICES = 3;
const IDLE: EngineSound = { rpm: 3800, throttle: 0, speed: 0, slide: 0, rumble: 0, ers: false, crowd: 0, cockpit: false, heat: 0 };

const ramp = (a: number, b: number, x: number) => saturate((x - a) / (b - a));

/** Share of each recorded note at one engine speed. Neighbours cross at equal power. */
export function noteMix(rpm: number): number[] {
  const mix = NOTES.map(() => 0);
  if (rpm <= NOTES[0]) mix[0] = 1;
  else if (rpm >= NOTES[NOTES.length - 1]) mix[NOTES.length - 1] = 1;
  else {
    const i = NOTES.findIndex((n) => n > rpm) - 1;
    const x = Math.log(rpm / NOTES[i]) / Math.log(NOTES[i + 1] / NOTES[i]);
    mix[i] = Math.cos((x * Math.PI) / 2);
    mix[i + 1] = Math.sin((x * Math.PI) / 2);
  }
  return mix;
}

/** Engines, tyres, crowd and the score of the race. */
export class RaceAudio {
  readonly stage: Stage;
  private readonly score: Score<'air' | 'pulse' | 'drive' | 'climax'>;
  private notes?: { on: Loop; off: Loop }[];
  private loops!: Record<LoopName, Loop>;
  private rivals: Loop[] = [];
  private readonly closing = new Map<number, number>();
  private scene: RaceScene = 'menu';
  private curtained = false;
  private quiet = false;
  private heat = 0;
  private load = 0;
  private overrun = 0;
  private pop = 0;
  private scraping = 0;
  private clock = 0;
  private nextPlace = 0;
  private nextCrash = 0;
  private lastCrash = 0;

  constructor() {
    this.stage = new Stage(import('../audio/raceSounds').then((m) => m.sounds), () => this.build());
    this.score = new Score(this.stage, ['air', 'pulse', 'drive', 'climax'], 132);
  }

  private build(): void {
    const { stage } = this;
    this.notes = NOTES.map((_, i) => ({ on: stage.loop(`on${i}`, 'engine'), off: stage.loop(`off${i}`, 'engine') }));
    this.loops = Object.fromEntries(LOOPS.map((n) => [n, stage.loop(n, 'effects')])) as Record<LoopName, Loop>;
    this.rivals = Array.from({ length: RIVAL_VOICES }, () => stage.loop('on2', 'engine'));
    this.score.start();
    this.play();
  }

  start(): void {
    this.stage.open();
  }

  get muted(): boolean {
    return this.stage.muted;
  }

  setMuted(on: boolean): void {
    this.stage.setMuted(on);
  }

  setScene(scene: RaceScene): void {
    if (scene === this.scene) return;
    // Bar one lands with the green light.
    if (scene === 'race') this.score.start();
    this.scene = scene;
    this.heat = scene === 'race' ? 0.4 : 0;
    this.play();
  }

  /** The film brings its own sound. */
  curtain(on: boolean): void {
    if (on === this.curtained) return;
    this.curtained = on;
    if (on) this.drive(IDLE, [], 0);
    this.play();
  }

  private play(): void {
    const h = this.heat;
    const levels = {
      menu: { air: 1.5 },
      grid: { air: 1 },
      lights: { air: 0.16 },
      race: { air: 0.32, pulse: 0.42, drive: 0.46 * ramp(0.2, 0.5, h), climax: 0.5 * ramp(0.55, 0.85, h) },
      after: { air: 1.1, climax: 0.4 },
    }[this.scene];
    const fast = this.curtained || this.scene === 'lights';
    this.score.mix(this.curtained ? {} : levels, this.curtained ? 0.1 : this.scene === 'race' && this.clock < 1.5 ? 0.02 : 0.8, fast ? 0.15 : 2);
  }

  private drive(e: EngineSound, passing: readonly PassingCar[], dt: number): void {
    const { stage, notes, loops } = this;
    if (!notes) return;
    const alive = e.speed > 0.5 || e.rpm > 3900 || e.throttle > 0 || dt > 0 ? 1 : 0;
    this.load += (e.throttle - this.load) * (1 - Math.exp(-dt / 0.045));
    const on = Math.sin((saturate(this.load) * Math.PI) / 2);
    const off = Math.cos((saturate(this.load) * Math.PI) / 2);
    const rev = e.rpm / MAX_RPM;
    const mix = noteMix(e.rpm);
    const body = alive * (0.46 + 0.42 * rev);
    notes.forEach((n, i) => {
      const rate = clamp(e.rpm / NOTES[i], 0.6, 1.6);
      stage.glide(n.on.source.playbackRate, rate, 0.015);
      stage.glide(n.off.source.playbackRate, rate, 0.015);
      stage.glide(n.on.gain.gain, body * mix[i] * on, 0.02);
      stage.glide(n.off.gain.gain, body * mix[i] * off * 0.8, 0.02);
    });
    const set = (n: LoopName, gain: number, rate = 1, lag = 0.05) => {
      stage.glide(loops[n].gain.gain, alive * gain, lag);
      stage.glide(loops[n].source.playbackRate, rate, 0.05);
    };
    const v = saturate(e.speed / 90);
    set('turbo', (0.12 + 0.3 * on * rev + (e.ers ? 0.25 : 0)) * saturate(e.speed / 6), 0.6 + 0.75 * rev + (e.ers ? 0.12 : 0));
    set('skid', 0.75 * clamp(e.slide - 0.12, 0, 0.8) * saturate(e.speed / 14), 0.85 + 0.25 * e.slide);
    set('road', 0.34 * v ** 0.8, 0.7 + 0.6 * v);
    set('wind', 0.5 * v ** 2, 0.8 + 0.5 * v);
    set('kerb', 0.55 * e.rumble, clamp(e.speed / 26, 0.35, 3), 0.012);
    set('crowd', 0.55 * e.crowd, 1, 0.3);
    this.scraping = Math.max(0, this.scraping - dt * 5);
    set('scrape', 0.6 * this.scraping, 0.8 + 0.5 * v, 0.02);
    // The driver sits in front of the engine, behind the halo and inside a helmet.
    stage.setInside(e.cockpit ? 0.32 : 0);
    stage.setEcho(alive * 0.24);

    this.rivals.forEach((voice, i) => {
      const car = passing[i];
      stage.glide(voice.gain.gain, car ? 0.62 / (1 + (car.distance / 9) ** 1.6) : 0, 0.05);
      if (!car) return;
      stage.glide(voice.pan.pan, clamp(car.pan, -0.9, 0.9), 0.05);
      stage.glide(voice.tone.frequency, clamp(60000 / car.distance, 700, 9000), 0.05);
      const doppler = 340 / (340 - clamp(car.closing, -120, 120));
      stage.glide(voice.source.playbackRate, (0.78 + ((car.speed * 0.0295) % 0.5)) * doppler, 0.04);
    });
    // Air slaps between two cars as they cross.
    for (const car of passing) {
      const before = this.closing.get(car.id) ?? 0;
      if (before > 4 && car.closing <= 0 && car.distance < 14) stage.hit('whoosh', { gain: clamp(before / 22, 0.25, 0.9), rate: 0.9 + Math.random() * 0.25, pan: car.pan * 0.5 });
      this.closing.set(car.id, car.closing);
    }
  }

  update(e: EngineSound, passing: readonly PassingCar[], dt: number): void {
    const { stage } = this;
    if (!stage.ready || this.curtained) return;
    if (this.quiet) {
      this.quiet = false;
      stage.muffle(false);
    }
    this.clock = this.scene === 'race' ? this.clock + dt : 0;
    // Lifting off at high revs: the valve sneezes, then fuel burns in the pipe.
    if (this.load > 0.6 && e.throttle < 0.2 && e.rpm > 7500) {
      if (this.overrun <= 0) stage.hit('valve', { gain: 0.6, rate: 0.9 + Math.random() * 0.2 });
      this.overrun = 1.1;
    }
    if (e.throttle > 0.4) this.overrun = 0;
    this.overrun -= dt;
    this.pop -= dt;
    if (this.overrun > 0 && this.pop <= 0) {
      this.crackle(0.35 + 0.3 * Math.random());
      this.pop = 0.16 + Math.random() * 0.35;
    }
    this.drive(e, passing, dt);
    this.heat += (e.heat - this.heat) * (1 - Math.exp(-dt / (e.heat > this.heat ? 1.2 : 6)));
    this.play();
  }

  /** Pause: the race stops, the music plays on behind a door. */
  silence(): void {
    this.drive(IDLE, [], 0);
    this.closing.clear();
    this.quiet = true;
    this.stage.muffle(true);
  }

  /** The menu has music and no engines. */
  rest(): void {
    this.silence();
    this.quiet = false;
    this.stage.muffle(false);
  }

  private crackle(gain: number): void {
    this.stage.hit(Math.random() < 0.5 ? 'pop0' : 'pop1', { gain, rate: 0.88 + Math.random() * 0.3, bus: 'engine' });
  }

  impact(force: number): void {
    // Cars that lean on each other touch many times a second: one hit, then a scrape.
    const { now } = this.stage;
    this.scrape(0.3 + force * 0.08);
    if (now < this.nextCrash && force < this.lastCrash * 1.5) return;
    this.nextCrash = now + 0.45;
    this.lastCrash = force;
    const gain = clamp(force * 0.09, 0.12, 1);
    this.stage.hit(`crash${Math.floor(Math.random() * 3)}`, { gain, rate: 1.2 - 0.3 * saturate(force / 12) + Math.random() * 0.1, tone: 2500 + 1600 * force });
    if (force > 5) this.stage.duck(0.5, 1.2);
  }

  /** Bodywork drags along a wall or the road. */
  scrape(amount: number): void {
    this.scraping = Math.max(this.scraping, saturate(amount));
  }

  shift(up: boolean): void {
    if (up) this.stage.hit('up', { gain: 0.5, rate: 0.95 + Math.random() * 0.1, bus: 'engine' });
    else this.crackle(0.75);
  }

  light(count: number): void {
    this.stage.hit('light', { bus: 'music', gain: 0.55 + 0.06 * count, rate: 2 ** ((count - 1) / 24) });
  }

  go(): void {
    this.stage.hit('go', { bus: 'music' });
    this.stage.hit('cheer', { gain: 0.6 });
  }

  cue(name: RaceCue): void {
    const { stage } = this;
    // Places change hands often in the first corners. Only mark the first of a flurry.
    if (name === 'gain' || name === 'lost') {
      if (stage.now < this.nextPlace) return;
      this.nextPlace = stage.now + 3;
    }
    const end = name === 'win' || name === 'finish';
    const delay = this.score.untilBeat();
    stage.hit(name, { bus: 'music', gain: name === 'lost' ? 0.7 : 0.95, delay });
    if (end || name === 'final') stage.duck(end ? 0.75 : 0.5, end ? 4.5 : 2.6, delay);
    if (end) stage.hit('cheer', { gain: name === 'win' ? 1 : 0.6, delay });
  }
}
