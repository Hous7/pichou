import { clamp, saturate } from '../core/math';
import { Score } from './Score';
import { Stage, type Loop } from './Stage';

export interface JetSound {
  /** 0 at cruise, 1 at full boost. */
  speed: number;
  boosting: boolean;
  bank: number;
  /** A hostile missile is tracking the aircraft. */
  threat: boolean;
  /** 0..1 progress of the player's lock. */
  lock: number;
  flying: boolean;
  cockpit: boolean;
  /** 0..1, from an empty sky to a fight for survival. */
  danger: number;
}

export type FlightScene = 'menu' | 'free' | 'brief' | 'fight' | 'end';
export type FlightCue = 'start' | 'wave' | 'clear' | 'win' | 'lose' | 'down';

const LOOPS = ['jet', 'burner', 'turbine', 'wind'] as const;
type LoopName = (typeof LOOPS)[number];
const IDLE: JetSound = { speed: 0, boosting: false, bank: 0, threat: false, lock: 0, flying: false, cockpit: false, danger: 0 };
/** Sound covers this many metres a second, so far explosions arrive late. */
const SOUND_SPEED = 340;

const ramp = (a: number, b: number, x: number) => saturate((x - a) / (b - a));

/** Jet, weapons, warnings and the score of the flight. */
export class FlightAudio {
  readonly stage: Stage;
  private readonly score: Score<'air' | 'pulse' | 'battle' | 'climax'>;
  private loops?: Record<LoopName, Loop>;
  private scene: FlightScene = 'menu';
  private curtained = false;
  private quiet = false;
  private danger = 0;
  private warn = 0;
  private burning = false;
  private shot = 0;

  constructor() {
    this.stage = new Stage(import('./flightSounds').then((m) => m.sounds), () => this.build());
    this.score = new Score(this.stage, ['air', 'pulse', 'battle', 'climax'], 96);
  }

  private build(): void {
    this.loops = Object.fromEntries(LOOPS.map((n) => [n, this.stage.loop(n, 'engine')])) as Record<LoopName, Loop>;
    this.stage.setEcho(0.12);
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

  setScene(scene: FlightScene): void {
    if (scene === this.scene) return;
    // A new flight begins the piece again, so the opening lands with the start.
    if (this.scene === 'menu' && scene !== 'end') this.score.start();
    this.scene = scene;
    if (scene === 'menu' || scene === 'end') this.danger = 0;
    this.play();
  }

  /** The film brings its own sound. */
  curtain(on: boolean): void {
    if (on === this.curtained) return;
    this.curtained = on;
    if (on) this.engines(IDLE);
    this.play();
  }

  private play(): void {
    const d = this.danger;
    const levels = {
      menu: { air: 1.15 },
      free: { air: 0.8, pulse: 0.5 * ramp(0.35, 0.9, d) },
      brief: { air: 0.5, pulse: 0.7 },
      fight: { air: 0.3 * (1 - d), pulse: 0.6, battle: 0.42 + 0.25 * ramp(0.15, 0.5, d), climax: 0.65 * ramp(0.5, 0.8, d) },
      end: { air: 0.9 },
    }[this.scene];
    this.score.mix(this.curtained ? {} : levels, this.curtained ? 0.1 : 0.7, this.curtained ? 0.1 : 1.8);
  }

  private engines(s: JetSound): void {
    const { loops, stage } = this;
    if (!loops) return;
    const on = s.flying ? 1 : 0;
    const burn = s.boosting ? 1 : 0;
    const turn = Math.min(1, Math.abs(s.bank));
    const set = (n: LoopName, gain: number, rate: number, lag = 0.14) => {
      stage.glide(loops[n].gain.gain, on * gain, s.flying ? lag : 0.05);
      stage.glide(loops[n].source.playbackRate, rate, 0.2);
    };
    set('jet', 0.75 + 0.3 * s.speed, 0.82 + 0.34 * s.speed);
    set('burner', 0.75 * burn, 0.92 + 0.16 * s.speed, burn ? 0.09 : 0.3);
    set('turbine', s.cockpit ? 0.5 : 0.24, 0.8 + 0.42 * s.speed + 0.06 * burn);
    set('wind', 0.12 + 0.3 * s.speed + 0.22 * turn, 0.85 + 0.35 * s.speed);
    stage.setInside(s.cockpit ? 0.62 : 0);
    if (s.boosting && !this.burning && s.flying) stage.hit('ignite', { gain: 0.7 });
    this.burning = s.boosting;
  }

  update(s: JetSound, dt: number): void {
    const { stage } = this;
    if (!stage.ready || this.curtained) return;
    if (this.quiet) {
      this.quiet = false;
      stage.muffle(false);
    }
    this.engines(s);
    // Tension climbs fast and lets go slowly.
    this.danger += (s.danger - this.danger) * (1 - Math.exp(-dt / (s.danger > this.danger ? 0.8 : 5)));
    this.play();
    this.warn -= dt;
    if (this.warn > 0 || !s.flying) return;
    if (s.threat) {
      stage.hit('alarm', { gain: 0.8 });
      this.warn = 0.24;
    } else if (s.lock >= 1) {
      stage.hit('locked', { gain: 0.6 });
      this.warn = 0.4;
    } else if (s.lock > 0.05) {
      stage.hit('seek', { gain: 0.6 });
      this.warn = 0.32 - 0.16 * s.lock;
    }
  }

  /** Pause: the world stops, the music plays on behind a door. */
  silence(): void {
    this.engines(IDLE);
    this.quiet = true;
    this.stage.muffle(true);
  }

  cue(name: FlightCue): void {
    const { stage } = this;
    const delay = name === 'down' || name === 'start' ? 0 : this.score.untilBeat();
    stage.hit(name, { bus: 'music', gain: 0.95, delay });
    stage.duck(name === 'win' || name === 'lose' ? 0.8 : 0.45, name === 'win' || name === 'lose' ? 5 : 2.4, delay);
  }

  cannon(): void {
    this.stage.hit(`gun${this.shot++ % 4}`, { gain: 0.46, rate: 0.96 + Math.random() * 0.08, pan: this.shot % 2 ? 0.22 : -0.22 });
  }

  missile(): void {
    this.stage.hit('missile', { gain: 0.85, rate: 0.95 + Math.random() * 0.1 });
    this.stage.duck(0.3, 1.2);
  }

  flares(): void {
    this.stage.hit('flares', { gain: 0.7 });
  }

  /** `pan` runs from -1 left to 1 right. */
  explosion(distance: number, scale = 1, pan = 0): void {
    const near = clamp(300 / (distance + 140), 0, 1.25) * clamp(scale, 0.4, 1.3);
    const delay = Math.min(1.6, distance / SOUND_SPEED / 2);
    const rate = (0.94 + Math.random() * 0.12) / clamp(scale, 0.8, 1.35) ** 0.4;
    if (near > 0.16) {
      this.stage.hit(`blast${Math.floor(Math.random() * 3)}`, { gain: near, rate, pan: pan * 0.7, tone: 1200 + 17000 * saturate(near), delay });
      this.stage.duck(0.6 * saturate(near), 1.8, delay);
    }
    if (distance > 350) this.stage.hit('far', { gain: clamp(700 / distance, 0.12, 0.8), rate, pan: pan * 0.5, delay });
  }

  hit(): void {
    this.stage.hit(Math.random() < 0.5 ? 'hit0' : 'hit1', { gain: 0.8, rate: 0.93 + Math.random() * 0.14 });
    this.stage.duck(0.35, 0.8);
  }

  /** A raider tears past close by. */
  pass(pan: number, distance: number): void {
    this.stage.hit('pass', { gain: 0.9 * saturate(1.25 - distance / 260), rate: 0.92 + Math.random() * 0.2, pan: pan * 0.4 });
  }
}
