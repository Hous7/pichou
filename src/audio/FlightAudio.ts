import { clamp } from '../core/math';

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
}

/** Jet, weapons and warnings. Everything is synthesised, so the game ships no audio files. */
export class FlightAudio {
  muted = false;
  private ctx?: AudioContext;
  private master!: GainNode;
  private noise!: AudioBuffer;
  private roar!: { gain: GainNode; tone: BiquadFilterNode };
  private hiss!: { gain: GainNode; tone: BiquadFilterNode };
  private turbine!: { osc: OscillatorNode; gain: GainNode }[];
  private beep = 0;

  /** Browsers allow sound only after a key press or tap. */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    try {
      this.ctx = new AudioContext();
    } catch {
      return;
    }
    const { ctx } = this;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.75;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.ratio.value = 8;
    this.master.connect(limiter).connect(ctx.destination);
    this.noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    // Mostly brown noise, for weight.
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.03 * white) / 1.03;
      data[i] = last * 2.6 + white * 0.16;
    }
    const layer = (type: BiquadFilterType, frequency: number) => {
      const source = ctx.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      const tone = ctx.createBiquadFilter();
      tone.type = type;
      tone.frequency.value = frequency;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(tone).connect(gain).connect(this.master);
      source.start(0, Math.random() * 2);
      return { gain, tone };
    };
    this.roar = layer('lowpass', 300);
    this.hiss = layer('bandpass', 1800);
    this.turbine = [1, 1.503].map((ratio) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 1100 * ratio;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      osc.connect(gain).connect(this.master);
      osc.start();
      return { osc, gain };
    });
  }

  setMuted(on: boolean): void {
    this.muted = on;
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0 : 0.75, this.ctx.currentTime, 0.03);
  }

  update(s: JetSound, dt: number): void {
    const { ctx } = this;
    if (!ctx) return;
    const now = ctx.currentTime;
    const set = (p: AudioParam, v: number, lag = 0.12) => p.setTargetAtTime(v, now, lag);
    const on = s.flying ? 1 : 0;
    const burn = s.boosting ? 1 : 0;
    set(this.roar.gain.gain, on * (0.42 + 0.3 * s.speed + 0.5 * burn));
    set(this.roar.tone.frequency, 260 + 420 * s.speed + 620 * burn);
    set(this.hiss.gain.gain, on * (0.1 + 0.16 * s.speed + 0.12 * Math.min(1, Math.abs(s.bank))));
    set(this.hiss.tone.frequency, 1500 + 1500 * s.speed);
    this.turbine.forEach((t, i) => {
      set(t.osc.frequency, (980 + 640 * s.speed + 160 * burn) * (i ? 1.503 : 1), 0.3);
      set(t.gain.gain, on * 0.012);
    });
    // Warnings: fast pips for a missile, quickening pips toward a lock.
    this.beep -= dt;
    if (this.beep <= 0 && on) {
      if (s.threat) {
        this.tone(1480, 0.06, 0.14);
        this.beep = 0.13;
      } else if (s.lock > 0.05) {
        this.tone(s.lock >= 1 ? 1180 : 820, 0.05, 0.05);
        this.beep = s.lock >= 1 ? 0.12 : 0.32 - 0.16 * s.lock;
      }
    }
  }

  silence(): void {
    this.update({ speed: 0, boosting: false, bank: 0, threat: false, lock: 0, flying: false }, 0);
  }

  tone(frequency: number, length: number, gain: number): void {
    if (!this.ctx) return;
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.frequency.value = frequency;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.setTargetAtTime(0, ctx.currentTime + length * 0.6, length * 0.25);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(ctx.currentTime + length * 2.5);
  }

  private burst(type: BiquadFilterType, from: number, to: number, gain: number, length: number): void {
    if (!this.ctx) return;
    const { ctx } = this;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(from, ctx.currentTime);
    filter.frequency.exponentialRampToValueAtTime(to, ctx.currentTime + length);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0005, ctx.currentTime + length);
    source.connect(filter).connect(g).connect(this.master);
    source.start(0, Math.random() * 1.5, length);
  }

  cannon(): void {
    this.burst('lowpass', 1500, 300, 0.75, 0.07);
  }

  missile(): void {
    this.burst('bandpass', 2600, 420, 1.3, 1.3);
  }

  flares(): void {
    this.burst('highpass', 1200, 3000, 0.4, 0.35);
  }

  explosion(distance: number): void {
    const near = clamp(260 / (distance + 120), 0.06, 1.4);
    this.burst('lowpass', 900 * Math.min(1, near + 0.25), 45, 2.6 * near, 1.9);
  }

  hit(): void {
    this.burst('bandpass', 700, 180, 1.4, 0.16);
  }
}
