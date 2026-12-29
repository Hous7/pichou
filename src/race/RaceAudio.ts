import { clamp, saturate } from '../core/math';
import { MAX_RPM } from './CarPhysics';

/** Engine speed at which the recorded loop plays at its natural rate. */
const LOOP_RPM = 6000;
const VOICES = 3;

export interface EngineSound {
  rpm: number;
  throttle: number;
  speed: number;
  slide: number;
  rumble: number;
  ers: boolean;
  /** 0..1 closeness to the grandstands. */
  crowd: number;
}

export interface PassingCar {
  /** Metres, and -1..1 left to right as seen by the camera. */
  distance: number;
  pan: number;
  /** Closing speed, m/s. */
  closing: number;
  speed: number;
}

/** All sound is synthesised, so the game ships without audio files. */
export class RaceAudio {
  muted = false;
  private ctx?: AudioContext;
  private master!: GainNode;
  private engine!: { load: AudioBufferSourceNode; coast: AudioBufferSourceNode; loadGain: GainNode; coastGain: GainNode; tone: BiquadFilterNode };
  private whine!: { osc: OscillatorNode; gain: GainNode };
  private squeal!: GainNode;
  private squealTone!: BiquadFilterNode;
  private wind!: GainNode;
  private kerb!: { osc: OscillatorNode; gain: GainNode };
  private crowd!: GainNode;
  private noise!: AudioBuffer;
  private readonly others: { source: AudioBufferSourceNode; gain: GainNode; pan: StereoPannerNode }[] = [];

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
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -14;
    limiter.ratio.value = 8;
    this.master.connect(limiter).connect(ctx.destination);

    this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

    const loaded = this.engineLoop(1);
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.Q.value = 0.6;
    const voice = (buffer: AudioBuffer) => {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(gain).connect(tone);
      source.start();
      return { source, gain };
    };
    const load = voice(loaded);
    const coast = voice(this.engineLoop(0));
    tone.connect(this.master);
    this.engine = { load: load.source, coast: coast.source, loadGain: load.gain, coastGain: coast.gain, tone };

    const osc = (type: OscillatorType) => {
      const o = ctx.createOscillator();
      o.type = type;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      o.connect(gain).connect(this.master);
      o.start();
      return { osc: o, gain };
    };
    this.whine = osc('sine');
    this.kerb = osc('square');
    const hiss = (type: BiquadFilterType, frequency: number, q: number) => {
      const source = ctx.createBufferSource();
      source.buffer = this.noise;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = frequency;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(this.master);
      source.start();
      return { gain, filter };
    };
    const squeal = hiss('bandpass', 1150, 7);
    this.squeal = squeal.gain;
    this.squealTone = squeal.filter;
    this.wind = hiss('lowpass', 700, 0.4).gain;
    this.crowd = hiss('bandpass', 820, 0.7).gain;

    for (let i = 0; i < VOICES; i++) {
      const source = ctx.createBufferSource();
      source.buffer = loaded;
      source.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const pan = ctx.createStereoPanner();
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 3200;
      source.connect(filter).connect(gain).connect(pan).connect(this.master);
      source.start();
      this.others.push({ source, gain, pan });
    }
  }

  /** Sixteen cycles of a V6: six uneven firings per two turns, with exhaust resonance. */
  private engineLoop(load: number): AudioBuffer {
    const ctx = this.ctx!;
    const cycle = Math.round((ctx.sampleRate * 120) / LOOP_RPM);
    const cycles = 16;
    const n = cycle * cycles;
    const buffer = ctx.createBuffer(1, n, ctx.sampleRate);
    const out = buffer.getChannelData(0);
    for (let c = 0; c < cycles; c++) {
      for (let k = 0; k < 6; k++) {
        const uneven = [0, 0.012, -0.006, 0.009, -0.011, 0.004][k];
        const at = Math.round((c + (k + uneven) / 6) * cycle);
        const force = (0.8 + 0.2 * [1, 0.72, 0.9, 0.78, 1, 0.7][k]) * (0.93 + 0.14 * Math.random());
        const length = Math.round(cycle * 0.55);
        for (let i = 0; i < length; i++) {
          const t = i / ctx.sampleRate;
          const decay = Math.exp(-t * (load ? 420 : 700));
          const body = Math.sin(2 * Math.PI * 310 * t) + 0.7 * Math.sin(2 * Math.PI * 640 * t + 0.6) + (load ? 0.5 : 0.2) * Math.sin(2 * Math.PI * 1480 * t);
          const grit = (Math.random() * 2 - 1) * (load ? 0.35 : 0.5);
          out[(at + i + n) % n] += force * decay * (body + grit);
        }
      }
    }
    let peak = 0;
    for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
    // Soft clipping adds the hard edge of a racing exhaust.
    for (let i = 0; i < n; i++) out[i] = Math.tanh((out[i] / peak) * (load ? 3.2 : 1.8)) * 0.6;
    return buffer;
  }

  setMuted(on: boolean): void {
    this.muted = on;
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0 : 0.7, this.ctx.currentTime, 0.03);
  }

  update(e: EngineSound, passing: readonly PassingCar[]): void {
    const { ctx } = this;
    if (!ctx) return;
    const now = ctx.currentTime;
    const set = (p: AudioParam, value: number, lag = 0.03) => p.setTargetAtTime(value, now, lag);
    const rate = e.rpm / LOOP_RPM;
    set(this.engine.load.playbackRate, rate, 0.012);
    set(this.engine.coast.playbackRate, rate, 0.012);
    set(this.engine.loadGain.gain, 0.05 + 0.3 * e.throttle);
    set(this.engine.coastGain.gain, 0.2 * (1 - e.throttle));
    set(this.engine.tone.frequency, 900 + 5200 * e.throttle * (e.rpm / MAX_RPM) + 900 * (e.rpm / MAX_RPM));
    set(this.whine.osc.frequency, 1400 + e.speed * (e.ers ? 62 : 48));
    set(this.whine.gain.gain, e.speed > 2 ? 0.006 + (e.ers ? 0.014 : 0) : 0);
    set(this.squeal.gain, 0.5 * clamp(e.slide - 0.12, 0, 0.8) * saturate(e.speed / 14));
    set(this.squealTone.frequency, 900 + 500 * e.slide);
    set(this.wind.gain, 0.24 * saturate(e.speed / 90) ** 2);
    set(this.kerb.osc.frequency, 26 + e.speed * 0.9);
    set(this.kerb.gain.gain, 0.09 * e.rumble, 0.01);
    set(this.crowd.gain, 0.12 * e.crowd, 0.3);
    this.others.forEach((v, i) => {
      const car = passing[i];
      const loud = car ? 0.5 / (1 + (car.distance / 9) ** 1.6) : 0;
      set(v.gain.gain, loud, 0.05);
      if (!car) return;
      set(v.pan.pan, clamp(car.pan, -0.9, 0.9), 0.05);
      const doppler = 340 / (340 - clamp(car.closing, -120, 120));
      set(v.source.playbackRate, ((5200 + ((car.speed * 260) % 5200)) / LOOP_RPM) * doppler, 0.04);
    });
  }

  silence(): void {
    this.update({ rpm: 3800, throttle: 0, speed: 0, slide: 0, rumble: 0, ers: false, crowd: 0 }, []);
    if (this.ctx) for (const g of [this.engine.loadGain, this.engine.coastGain]) g.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
  }

  private burst(type: BiquadFilterType, frequency: number, gain: number, length: number): void {
    if (!this.ctx) return;
    const { ctx } = this;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + length);
    source.connect(filter).connect(g).connect(this.master);
    source.start(0, Math.random(), length);
  }

  impact(force: number): void {
    this.burst('lowpass', 260 + force * 60, clamp(force * 0.12, 0.1, 1.2), 0.3);
    this.burst('highpass', 2400, clamp(force * 0.03, 0.02, 0.3), 0.18);
  }

  shift(up: boolean): void {
    this.burst('bandpass', up ? 900 : 520, 0.35, 0.06);
  }

  beep(frequency: number, length = 0.16, gain = 0.16): void {
    if (!this.ctx) return;
    const { ctx } = this;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.value = frequency;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, ctx.currentTime);
    g.gain.setTargetAtTime(0, ctx.currentTime + length * 0.6, length * 0.2);
    o.connect(g).connect(this.master);
    o.start();
    o.stop(ctx.currentTime + length * 2);
  }
}
