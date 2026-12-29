import { CORNERS, circuit, DRS_ZONE, lapDistance } from './circuit';
import type { OnTrack, Team } from './Rivals';

export type Phase = 'grid' | 'lights' | 'racing' | 'finished';
export type Mode = 'race' | 'trial';

export interface Entrant {
  team: Team;
  car: OnTrack;
  isPlayer: boolean;
  /** Metres since the start line, negative on the grid. */
  progress: number;
  /** Completed laps. */
  laps: number;
  lapStart: number;
  lastLap: number;
  bestLap: number;
  /** Race time at the flag, or 0. */
  finishTime: number;
  /** Clock when each 50 m of progress was passed, for real time gaps. */
  splits: Float32Array;
  lastS: number;
}

export type RaceEvent =
  | { type: 'light'; count: number }
  | { type: 'go' }
  | { type: 'lap'; entrant: Entrant; time: number; best: boolean }
  | { type: 'fastest'; entrant: Entrant; time: number }
  | { type: 'finalLap' }
  | { type: 'finish'; entrant: Entrant; position: number }
  | { type: 'position'; from: number; to: number }
  | { type: 'corner'; name: string };

const LIGHT_GAP = 0.9;
const SPLIT = 50;
export const LIGHT_COUNT = 5;

/** Start lights, lap timing, running order, DRS and the flag. Knows nothing about graphics. */
export class RaceDirector {
  phase: Phase = 'grid';
  /** Race clock. Starts at lights out. */
  time = 0;
  lights = 0;
  fastest = Infinity;
  drsArmed = false;
  readonly entrants: Entrant[];
  /** Entrants in running order. */
  order: Entrant[];
  readonly player: Entrant;
  private countdown = 0;
  private hold = 0;
  private playerPosition = 0;
  private corner = '';

  constructor(
    readonly mode: Mode,
    readonly laps: number,
    cars: readonly { team: Team; car: OnTrack; isPlayer: boolean }[],
    private readonly emit: (event: RaceEvent) => void,
    random: () => number = Math.random,
  ) {
    const splits = Math.ceil(((laps === Infinity ? 1 : laps) * circuit.length) / SPLIT) + 4;
    this.entrants = cars.map(({ team, car, isPlayer }) => {
      const d = lapDistance(car.s);
      return {
        team,
        car,
        isPlayer,
        progress: d > circuit.length / 2 ? d - circuit.length : d,
        laps: 0,
        lapStart: 0,
        lastLap: 0,
        bestLap: Infinity,
        finishTime: 0,
        splits: new Float32Array(splits).fill(NaN),
        lastS: car.s,
      };
    });
    this.player = this.entrants.find((e) => e.isPlayer)!;
    this.order = [...this.entrants];
    this.sort();
    this.playerPosition = this.position(this.player);
    this.hold = 0.6 + random() * 1.6;
  }

  get running(): boolean {
    return this.phase === 'racing' || this.phase === 'finished';
  }

  position(e: Entrant): number {
    return this.order.indexOf(e) + 1;
  }

  /** Time of the lap in progress. */
  lapTime(e: Entrant): number {
    return this.running ? Math.max(0, this.time - e.lapStart) : 0;
  }

  begin(): void {
    this.phase = 'lights';
    this.countdown = 0;
  }

  /** Time trial: no lights. The lap clock starts at the line. */
  rolling(): void {
    this.phase = 'racing';
  }

  update(dt: number): void {
    if (this.phase === 'lights') {
      this.countdown += dt;
      const lit = Math.min(LIGHT_COUNT, Math.floor(this.countdown / LIGHT_GAP));
      if (lit > this.lights) {
        this.lights = lit;
        this.emit({ type: 'light', count: lit });
      }
      if (this.countdown > LIGHT_COUNT * LIGHT_GAP + this.hold) {
        this.lights = 0;
        this.phase = 'racing';
        this.time = 0;
        this.emit({ type: 'go' });
      }
      return;
    }
    if (!this.running) return;
    const before = this.time;
    this.time += dt;
    for (const e of this.entrants) this.track(e, before, dt);
    this.sort();
    this.updateDrs();
    this.announce();
  }

  private track(e: Entrant, before: number, dt: number): void {
    const step = circuit.gap(e.lastS, e.car.s);
    e.lastS = e.car.s;
    if (e.finishTime) return;
    const from = e.progress;
    e.progress += step;
    if (step <= 0) return;
    if (this.mode === 'trial' && from < 0 && e.progress >= 0) e.lapStart = before + (dt * -from) / step;
    const mark = Math.floor(e.progress / SPLIT);
    if (mark >= 0 && mark < e.splits.length && Number.isNaN(e.splits[mark])) e.splits[mark] = this.time;

    const line = (e.laps + 1) * circuit.length;
    if (e.progress < line) return;
    const at = before + (dt * (line - from)) / step;
    const time = at - e.lapStart;
    e.laps++;
    e.lapStart = at;
    e.lastLap = time;
    const best = time < e.bestLap;
    if (best) e.bestLap = time;
    if (time < this.fastest) {
      this.fastest = time;
      if (this.mode === 'race' && e.laps > 1) this.emit({ type: 'fastest', entrant: e, time });
    }
    this.emit({ type: 'lap', entrant: e, time, best });
    if (e.laps >= this.laps) {
      e.finishTime = at;
      this.sort();
      this.emit({ type: 'finish', entrant: e, position: this.position(e) });
      if (e.isPlayer) this.phase = 'finished';
    } else if (e.isPlayer && e.laps === this.laps - 1) {
      this.emit({ type: 'finalLap' });
    }
  }

  private sort(): void {
    this.order.sort((a, b) => {
      if (a.finishTime && b.finishTime) return a.finishTime - b.finishTime;
      if (a.finishTime || b.finishTime) return a.finishTime ? -1 : 1;
      return b.progress - a.progress;
    });
  }

  /** Seconds between two entrants, measured where both have passed. */
  gapBetween(ahead: Entrant, behind: Entrant): number {
    if (ahead.finishTime && behind.finishTime) return behind.finishTime - ahead.finishTime;
    const mark = Math.floor(behind.progress / SPLIT);
    const passed = mark >= 0 ? ahead.splits[mark] : NaN;
    const own = mark >= 0 ? behind.splits[mark] : NaN;
    if (Number.isNaN(passed) || Number.isNaN(own)) {
      return Math.max(0, ahead.progress - behind.progress) / Math.max(behind.car.speed, 20);
    }
    return Math.max(0, own - passed);
  }

  /** The wing opens on the avenue when you are within a second of the car ahead. */
  private updateDrs(): void {
    const s = this.player.car.s;
    if (this.mode === 'trial') {
      this.drsArmed = true;
      return;
    }
    const since = circuit.wrapS(s - DRS_ZONE.detect);
    if (since < 20) {
      const place = this.position(this.player);
      this.drsArmed =
        place > 1 && this.player.laps >= 1 && this.gapBetween(this.order[place - 2], this.player) < 1;
    }
  }

  get drsAllowed(): boolean {
    const zone = circuit.wrapS(DRS_ZONE.end - DRS_ZONE.start);
    return this.drsArmed && circuit.wrapS(this.player.car.s - DRS_ZONE.start) < zone;
  }

  private announce(): void {
    const place = this.position(this.player);
    if (place !== this.playerPosition) {
      if (this.phase === 'racing' && this.time > 4) this.emit({ type: 'position', from: this.playerPosition, to: place });
      this.playerPosition = place;
    }
    const s = this.player.car.s;
    const near = CORNERS.find((c) => Math.abs(circuit.gap(s, c.s)) < 60);
    if (near && near.name !== this.corner) {
      this.corner = near.name;
      this.emit({ type: 'corner', name: near.name });
    }
  }
}

/** 71.234 -> "1:11.234" */
export function formatTime(t: number): string {
  if (!Number.isFinite(t) || t <= 0) return '--:--.---';
  const ms = Math.round(t * 1000);
  const minutes = Math.floor(ms / 60000);
  const seconds = ((ms % 60000) / 1000).toFixed(3).padStart(6, '0');
  return `${minutes}:${seconds}`;
}
