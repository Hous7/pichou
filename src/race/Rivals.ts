import { clamp, damp, hash2, lerp, saturate, smoothstep } from '../core/math';
import { CAR, circuit, type CircuitPoint } from './circuit';

/** What drivers need to know about any other car. */
export interface OnTrack {
  s: number;
  lat: number;
  speed: number;
}

export interface Team {
  name: string;
  driver: string;
  code: string;
  number: number;
  main: number;
  accent: number;
  trim: number;
  helmet: number;
}

/** Your papaya car, then an invented grid named after places around Le Kef. */
export const TEAMS: readonly Team[] = [
  { name: 'Papaya', driver: 'You', code: 'YOU', number: 71, main: 0xff7300, accent: 0x15171b, trim: 0x39c6f4, helmet: 0xffe14a },
  { name: 'Sicca Corse', driver: 'Y. Trabelsi', code: 'TRA', number: 16, main: 0xb80f1c, accent: 0x1a0c0e, trim: 0xf6e6c8, helmet: 0xffffff },
  { name: 'Mellegue', driver: 'A. Mansour', code: 'MAN', number: 33, main: 0x14235c, accent: 0x0a0f22, trim: 0xf4c21c, helmet: 0xe0343c },
  { name: 'Carthage Silver', driver: 'L. Haddad', code: 'HAD', number: 63, main: 0xaeb6bd, accent: 0x101316, trim: 0x19c9b6, helmet: 0x19c9b6 },
  { name: 'Jebel Dyr', driver: 'S. Gharbi', code: 'GHA', number: 14, main: 0x0b4f40, accent: 0x07231d, trim: 0xc9e23a, helmet: 0xc9e23a },
  { name: 'Medjerda', driver: 'N. Jaziri', code: 'JAZ', number: 23, main: 0x1b66d8, accent: 0x0d1c3a, trim: 0xffffff, helmet: 0xffffff },
  { name: 'Jugurtha', driver: 'K. Bouzid', code: 'BOU', number: 20, main: 0x1b1b1d, accent: 0x0b0b0c, trim: 0xd9ac4c, helmet: 0xd9ac4c },
  { name: 'Althiburos', driver: 'I. Sassi', code: 'SAS', number: 10, main: 0xe6679f, accent: 0x173a7a, trim: 0xffffff, helmet: 0x4aa3ff },
  { name: 'Zaghouan', driver: 'R. Ferchichi', code: 'FER', number: 77, main: 0xe9e9e4, accent: 0x8a1420, trim: 0x8a1420, helmet: 0x8a1420 },
  { name: 'Tozeur', driver: 'M. Ayari', code: 'AYA', number: 27, main: 0xf0c419, accent: 0x18181a, trim: 0x18181a, helmet: 0x26a65b },
];

const LENGTH = 5.6;
/** Side-by-side cars keep this much between centres. */
const ELBOW = 2.35;

/** AI driver that follows the racing line and moves off it to pass or defend. */
export class Rival implements OnTrack {
  s = 0;
  lat = 0;
  speed = 0;
  lateral = 0;
  heading = 0;
  x = 0;
  y = 0;
  z = 0;
  braking = 0;
  steer = 0;
  /** Sideways offset the driver wants from the racing line. */
  private offset = 0;
  /** Extra sideways speed after contact. */
  private knock = 0;
  private spin = 0;
  private readonly point = {} as CircuitPoint;

  constructor(
    readonly index: number,
    readonly team: Team,
  ) {}

  /** Yaw wobble after contact, radians. */
  get wobble(): number {
    return this.spin;
  }

  reset(s: number, lat: number): void {
    this.s = circuit.wrapS(s);
    this.lat = lat;
    this.speed = this.lateral = this.knock = this.spin = this.braking = this.steer = 0;
    this.offset = lat - circuit.at(this.s, this.point).line;
    this.sync();
  }

  hit(sideways: number, slow: number): void {
    this.knock += clamp(sideways, -4, 4);
    this.spin += clamp(sideways * 0.05, -0.18, 0.18);
    this.speed = Math.max(0, this.speed - slow);
  }

  /** `pace` scales the solved lap speed. `launch` is seconds since lights out. */
  update(dt: number, pace: number, launch: number, field: readonly OnTrack[], time: number): void {
    const reaction = 0.18 + 0.16 * hash2(this.index, 5);
    if (launch < reaction) return;

    // Small drifts in pace make drivers look less mechanical.
    const mood = 1 + 0.008 * Math.sin(time * 0.23 + this.index * 2.4) + 0.005 * Math.sin(time * 0.71 + this.index);
    const skill = pace * mood;
    const v = this.speed;
    let limit = 200;
    for (let d = 0; d < 20 + v * 1.9; d += 6) {
      const corner = circuit.speed[circuit.indexAt(this.s + d)] * skill;
      limit = Math.min(limit, Math.sqrt(corner * corner + 2 * 26 * d));
    }

    const here = circuit.at(this.s, this.point);
    let want = 0;
    let tow = 0;
    let blocked: OnTrack | undefined;
    let blockedGap = Infinity;
    for (const other of field) {
      if (other === this) continue;
      const gap = circuit.gap(this.s, other.s);
      if (gap <= 0 || gap > 45) continue;
      const beside = Math.abs(other.lat - this.lat);
      if (beside < 1.7 && gap > LENGTH) tow = Math.max(tow, 1 - gap / 45);
      if (beside < ELBOW + 0.2 && gap < LENGTH + 5 + Math.max(0, v - other.speed) * 1.4 && gap < blockedGap) {
        blocked = other;
        blockedGap = gap;
      }
    }
    if (blocked) {
      // Go round on the side with more road.
      const roomLeft = blocked.lat + here.halfWidth;
      const roomRight = here.halfWidth - blocked.lat;
      const side = roomRight > roomLeft ? 1 : -1;
      want = blocked.lat + side * ELBOW - here.line;
      const tight = smoothstep(0.012, 0.03, Math.abs(here.curvature));
      if (Math.abs(blocked.lat - this.lat) < ELBOW - 0.35) {
        const safe = blocked.speed + (blockedGap - LENGTH - 0.8) * lerp(1.6, 0.9, tight);
        limit = Math.min(limit, Math.max(0, safe));
      }
    }
    // Leave room for anyone alongside.
    for (const other of field) {
      if (other === this) continue;
      const gap = circuit.gap(this.s, other.s);
      if (Math.abs(gap) > LENGTH + 0.6) continue;
      const beside = this.lat - other.lat;
      if (Math.abs(beside) < ELBOW) {
        const away = beside === 0 ? (this.index % 2 ? 1 : -1) : Math.sign(beside);
        want = other.lat + away * ELBOW - here.line;
      }
    }

    // --- Speed ---
    const drive = Math.min(CAR.power / Math.max(v, 9), lerp(13, 19, saturate(launch / 2.5)));
    const air = CAR.drag * (1 - 0.3 * tow) * v * v + CAR.rolling;
    const climb = CAR.gravity * Math.sin(here.slope);
    let accel: number;
    if (v < limit) accel = Math.min(drive * lerp(0.93, 1, saturate((pace - 0.8) * 5)) - air - climb, (limit - v) * 8);
    else accel = Math.max(-46, (limit - v) * 7);
    this.speed = Math.max(0, v + accel * dt);
    this.braking = damp(this.braking, accel < -6 ? 1 : 0, 14, dt);

    // --- Position across the road ---
    const edge = here.halfWidth - 0.95;
    this.offset = damp(this.offset, want, blocked ? 2.4 : 1.1, dt);
    const target = clamp(here.line + this.offset, -edge, edge);
    const reach = Math.min(7, 0.5 + v * 0.13);
    const before = this.lat;
    this.lat += clamp((target - this.lat) * 5, -reach, reach) * dt + this.knock * dt;
    this.knock = damp(this.knock, 0, 4, dt);
    this.spin = damp(this.spin, 0, 5, dt);
    this.lat = clamp(this.lat, -(here.wallLeft - 1), here.wallRight - 1);
    this.lateral = damp(this.lateral, (this.lat - before) / dt, 12, dt);
    this.s = circuit.wrapS(this.s + (this.speed * dt) / Math.max(0.5, 1 - here.curvature * this.lat));
    this.steer = damp(this.steer, clamp(here.curvature * 3.5, -0.4, 0.4), 10, dt);
    this.sync();
  }

  private sync(): void {
    const p = circuit.at(this.s, this.point);
    circuit.place(this.s, this.lat, this);
    this.heading = p.heading - Math.atan2(this.lateral, Math.max(this.speed, 6)) - this.spin;
  }
}
