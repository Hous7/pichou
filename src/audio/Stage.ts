import { clamp } from '../core/math';

/** Loops carry this much of themselves on both sides, see sound/studio.py. */
const LEAD = 0.12;
const VOLUME = 0.9;
const MUSIC_KEY = 'kef.music';

export interface Sounds {
  files: Record<string, string>;
  /** Length of each loop in seconds. */
  loops: Record<string, number>;
}
export type Bus = 'effects' | 'engine' | 'music';

export interface Loop {
  source: AudioBufferSourceNode;
  gain: GainNode;
  tone: BiquadFilterNode;
  pan: StereoPannerNode;
}

export interface HitOptions {
  gain?: number;
  rate?: number;
  /** -1 left to 1 right. */
  pan?: number;
  /** Low-pass cutoff in Hz, for distance. */
  tone?: number;
  /** Seconds from now. */
  delay?: number;
  bus?: Bus;
}

/** Turns glob keys such as `../assets/sound/race/go.mp3` into `go`. */
export function named(files: Record<string, unknown>, loops: Record<string, number>): Sounds {
  return { files: Object.fromEntries(Object.entries(files).map(([path, url]) => [path.slice(path.lastIndexOf('/') + 1, -4), url as string])), loops };
}

/**
 * The mixing desk. Music steps back when something loud happens, the cockpit
 * dulls the outside world, and a soft limiter holds the total.
 */
export class Stage {
  muted = false;
  musicOn = true;
  ctx?: BaseAudioContext;
  private readonly bank = new Map<string, AudioBuffer>();
  private loops: Record<string, number> = {};
  private loaded = false;
  private wired = false;
  private master!: GainNode;
  private room!: GainNode;
  private outside!: BiquadFilterNode;
  private musicTone!: BiquadFilterNode;
  private musicLevel!: GainNode;
  private musicDuck!: GainNode;
  private readonly buses = {} as Record<Bus, AudioNode>;

  /** `onReady` builds the loops, once the sounds are decoded and the browser allows sound. */
  constructor(sounds: Promise<Sounds>, private readonly onReady: () => void) {
    try {
      this.musicOn = localStorage.getItem(MUSIC_KEY) !== 'off';
    } catch {
      // Private windows may refuse storage.
    }
    sounds.then((s) => this.decode(s)).catch((error: unknown) => console.warn('Sound is unavailable', error));
  }

  /** Decodes before the first click, so sound is there at once. Score layers use a lower rate to save memory. */
  private async decode({ files, loops }: Sounds): Promise<void> {
    if (typeof OfflineAudioContext === 'undefined') return;
    const fine = new OfflineAudioContext(2, 1, 44100);
    const score = new OfflineAudioContext(2, 1, 32000);
    this.loops = loops;
    await Promise.all(Object.entries(files).map(async ([name, url]) => {
      const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (c) => c.charCodeAt(0));
      this.bank.set(name, await (bytes.length > 300_000 ? score : fine).decodeAudioData(bytes.buffer));
    }));
    this.loaded = true;
    this.wire();
  }

  /** Browsers allow sound only after a key press or tap. */
  open(ctx?: BaseAudioContext): void {
    if (!this.ctx) {
      try {
        this.ctx = ctx ?? new AudioContext({ latencyHint: 'interactive' });
      } catch {
        return;
      }
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => this.sleep(document.hidden));
      this.wire();
    }
    this.sleep(false);
  }

  /** A hidden tab stops drawing, so it goes silent too. */
  private sleep(on: boolean): void {
    if (!(this.ctx instanceof AudioContext)) return;
    void (on ? this.ctx.suspend() : this.ctx.resume());
  }

  private wire(): void {
    const { ctx } = this;
    if (!ctx || !this.loaded || this.wired) return;
    this.wired = true;
    const gain = (value: number) => {
      const g = ctx.createGain();
      g.gain.value = value;
      return g;
    };
    const lowpass = () => {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 20000;
      f.Q.value = 0.5;
      return f;
    };
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -16;
    glue.knee.value = 12;
    glue.ratio.value = 3;
    glue.attack.value = 0.008;
    glue.release.value = 0.22;
    // Peaks bend smoothly toward full scale instead of clipping.
    const half = gain(0.5);
    const soft = ctx.createWaveShaper();
    soft.curve = Float32Array.from({ length: 2049 }, (_, i) => Math.tanh((i / 1024 - 1) * 2) * 0.97);
    this.master = gain(this.muted ? 0 : VOLUME);
    glue.connect(half).connect(soft).connect(this.master).connect(ctx.destination);

    this.outside = lowpass();
    this.outside.connect(glue);
    this.buses.engine = gain(1);
    this.buses.effects = gain(1);
    this.buses.engine.connect(this.outside);
    this.buses.effects.connect(this.outside);

    this.musicDuck = gain(1);
    this.musicTone = lowpass();
    this.musicLevel = gain(this.musicOn ? 1 : 0);
    this.buses.music = this.musicTone;
    this.musicTone.connect(this.musicDuck).connect(this.musicLevel).connect(glue);

    // House fronts throw the engine back at you.
    const echo = ctx.createConvolver();
    echo.buffer = this.street(ctx);
    this.room = gain(0);
    this.buses.engine.connect(this.room);
    this.room.connect(echo).connect(this.outside);
    this.onReady();
  }

  private street(ctx: BaseAudioContext): AudioBuffer {
    const n = Math.round(ctx.sampleRate * 0.9);
    const buffer = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const out = buffer.getChannelData(c);
      let last = 0;
      for (let i = 0; i < n; i++) {
        const t = i / ctx.sampleRate;
        last += ((Math.random() * 2 - 1) - last) * (0.5 - 0.35 * (t / 0.9));
        out[i] = t < 0.022 ? 0 : last * Math.exp(-t * 6.5);
      }
    }
    return buffer;
  }

  get ready(): boolean {
    return this.wired;
  }

  get now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  /** Moves a parameter smoothly. `lag` is the time constant in seconds. */
  glide(p: AudioParam, value: number, lag = 0.04): void {
    p.setTargetAtTime(value, this.now, lag);
  }

  loop(name: string, bus: Bus, at?: number): Loop {
    const ctx = this.ctx!;
    const source = ctx.createBufferSource();
    const buffer = this.bank.get(name)!;
    source.buffer = buffer;
    source.loop = true;
    // Any window of one period repeats cleanly, whatever silence a codec adds.
    source.loopStart = LEAD / 2;
    source.loopEnd = LEAD / 2 + this.loops[name];
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 20000;
    const pan = ctx.createStereoPanner();
    source.connect(tone).connect(gain).connect(pan).connect(this.buses[bus]);
    source.start(at ?? 0, at === undefined ? LEAD / 2 + Math.random() * this.loops[name] : LEAD);
    return { source, gain, tone, pan };
  }

  hit(name: string, { gain = 1, rate = 1, pan = 0, tone = 20000, delay = 0, bus = 'effects' }: HitOptions = {}): void {
    const { ctx } = this;
    const buffer = this.bank.get(name);
    if (!ctx || !this.wired || !buffer || gain < 0.004) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = gain;
    let node: AudioNode = source;
    if (tone < 18000) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = tone;
      node = node.connect(f);
    }
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      node = node.connect(p);
    }
    node.connect(g).connect(bus === 'music' ? this.musicLevel : this.buses[bus]);
    source.start(ctx.currentTime + delay);
  }

  /** Music drops by `depth` (0..1) and returns over `seconds`. */
  duck(depth: number, seconds: number, delay = 0): void {
    if (!this.wired) return;
    const p = this.musicDuck.gain;
    const t = this.now + delay;
    p.cancelScheduledValues(t);
    p.setTargetAtTime(1 - depth, t, 0.02);
    p.setTargetAtTime(1, t + seconds * 0.35, seconds * 0.3);
  }

  /** 0 in the open, 1 inside a closed cockpit. */
  setInside(amount: number): void {
    if (this.wired) this.glide(this.outside.frequency, 20000 * 0.09 ** amount, 0.08);
  }

  setEcho(amount: number): void {
    if (this.wired) this.glide(this.room.gain, amount, 0.25);
  }

  /** Music heard through a closed door, for the pause menu. */
  muffle(on: boolean): void {
    if (this.wired) this.glide(this.musicTone.frequency, on ? 420 : 20000, 0.12);
  }

  setMuted(on: boolean): void {
    this.muted = on;
    if (this.wired) this.glide(this.master.gain, on ? 0 : VOLUME, 0.03);
  }

  setMusic(on: boolean): void {
    this.musicOn = on;
    try {
      localStorage.setItem(MUSIC_KEY, on ? 'on' : 'off');
    } catch {
      // The choice then lasts for this visit.
    }
    if (this.wired) this.glide(this.musicLevel.gain, on ? 1 : 0, 0.15);
  }
}
