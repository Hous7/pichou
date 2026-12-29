export interface Wave {
  hunters: number;
  strikers: number;
  missiles: boolean;
  ace: boolean;
  brief: string;
}

export const WAVES: readonly Wave[] = [
  { hunters: 2, strikers: 0, missiles: false, ace: false, brief: 'Two raiders over the valley' },
  { hunters: 1, strikers: 2, missiles: false, ace: false, brief: 'Strikers are heading for the Kasbah' },
  { hunters: 3, strikers: 2, missiles: true, ace: false, brief: 'They carry missiles. Use flares' },
  { hunters: 2, strikers: 4, missiles: true, ace: false, brief: 'Four strikers inbound' },
  { hunters: 3, strikers: 3, missiles: true, ace: true, brief: 'Their leader is here' },
];

export type MissionEvent =
  | { type: 'brief'; wave: number; text: string }
  | { type: 'wave'; wave: Wave }
  | { type: 'cleared'; wave: number; bonus: number }
  | { type: 'won' | 'lost'; reason: string };

export type Phase = 'off' | 'brief' | 'fight' | 'won' | 'lost';

const BRIEF = 4;
const AIRCRAFT = 3;
/** Kills this close together multiply the score. */
const COMBO_WINDOW = 7;

/** Rules of the defence: waves, city, aircraft, score. Knows nothing about rendering. */
export class Mission {
  phase: Phase = 'off';
  wave = 0;
  score = 0;
  kills = 0;
  city = 100;
  hull = 100;
  aircraft = AIRCRAFT;
  combo = 1;
  time = 0;
  private timer = 0;
  private sinceKill = Infinity;
  private sinceHit = Infinity;

  constructor(private readonly emit: (e: MissionEvent) => void) {}

  get running(): boolean {
    return this.phase === 'brief' || this.phase === 'fight';
  }

  start(): void {
    Object.assign(this, { wave: 0, score: 0, kills: 0, city: 100, hull: 100, aircraft: AIRCRAFT, combo: 1, time: 0 });
    this.sinceKill = this.sinceHit = Infinity;
    this.brief();
  }

  stop(): void {
    this.phase = 'off';
  }

  private brief(): void {
    this.phase = 'brief';
    this.timer = BRIEF;
    this.emit({ type: 'brief', wave: this.wave + 1, text: WAVES[this.wave].brief });
  }

  update(dt: number, enemies: number): void {
    if (!this.running) return;
    this.time += dt;
    this.sinceKill += dt;
    this.sinceHit += dt;
    if (this.sinceKill > COMBO_WINDOW) this.combo = 1;
    if (this.sinceHit > 5) this.hull = Math.min(100, this.hull + 5 * dt);
    if (this.phase === 'brief') {
      this.timer -= dt;
      if (this.timer <= 0) {
        this.phase = 'fight';
        this.emit({ type: 'wave', wave: WAVES[this.wave] });
      }
    } else if (enemies === 0) {
      const bonus = 200 + Math.round(this.city) * 3;
      this.score += bonus;
      this.emit({ type: 'cleared', wave: this.wave + 1, bonus });
      if (++this.wave >= WAVES.length) this.end('won', 'Le Kef is safe');
      else this.brief();
    }
  }

  kill(ace: boolean): number {
    if (!this.running) return 0;
    this.combo = this.sinceKill <= COMBO_WINDOW ? Math.min(5, this.combo + 1) : 1;
    this.sinceKill = 0;
    this.kills++;
    const points = (ace ? 500 : 100) * this.combo;
    this.score += points;
    return points;
  }

  /** Returns true when the aircraft is destroyed. */
  damage(amount: number): boolean {
    if (!this.running) return false;
    this.sinceHit = 0;
    this.hull = Math.max(0, this.hull - amount);
    return this.hull === 0;
  }

  strike(amount: number): void {
    if (!this.running) return;
    this.city = Math.max(0, this.city - amount);
    if (this.city === 0) this.end('lost', 'The Kasbah has fallen');
  }

  loseAircraft(): void {
    if (!this.running) return;
    this.aircraft--;
    this.combo = 1;
    this.hull = 100;
    if (this.aircraft <= 0) this.end('lost', 'No aircraft left');
  }

  private end(phase: 'won' | 'lost', reason: string): void {
    this.phase = phase;
    if (phase === 'won') this.score += this.aircraft * 500;
    this.emit({ type: phase, reason });
  }
}
