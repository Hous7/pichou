import type { Loop, Stage } from './Stage';

/**
 * One piece of music in layers of equal length. All layers run together from
 * the same instant, so fading one in always lands on the beat and in key.
 */
export class Score<Layer extends string> {
  private loops?: Record<Layer, Loop>;
  private began = 0;
  private readonly beat: number;

  constructor(private readonly stage: Stage, private readonly layers: readonly Layer[], bpm: number) {
    this.beat = 60 / bpm;
  }

  /** Starts from bar one, `delay` seconds from now. */
  start(delay = 0.05): void {
    const { stage } = this;
    if (!stage.ready) return;
    const old = this.loops;
    this.began = stage.now + delay;
    this.loops = Object.fromEntries(this.layers.map((l) => [l, stage.loop(l, 'music', this.began)])) as Record<Layer, Loop>;
    if (!old) return;
    for (const l of this.layers) {
      stage.glide(old[l].gain.gain, 0, 0.05);
      old[l].source.stop(stage.now + 0.4);
    }
  }

  /** Fades each layer to its level. Layers rise faster than they leave. */
  mix(levels: Partial<Record<Layer, number>>, rise = 0.6, leave = 1.6): void {
    if (!this.loops) return;
    for (const l of this.layers) {
      const p = this.loops[l].gain.gain;
      const to = levels[l] ?? 0;
      this.stage.glide(p, to, to > p.value ? rise : leave);
    }
  }

  /** Seconds until the next beat, so cues land in time. */
  untilBeat(): number {
    const since = this.stage.now - this.began;
    if (since < 0) return 0;
    return this.beat - (since % this.beat);
  }
}
