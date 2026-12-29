/** Lowers render scale when frames run long, and raises it again when there is room. */
export class AdaptiveResolution {
  private scale: number;
  private average = 1 / 60;
  private settle = 3;

  constructor(
    private readonly max: number,
    private readonly apply: (scale: number) => void,
    private readonly min = 0.6,
  ) {
    this.scale = max;
  }

  update(frameTime: number): void {
    // Ignore hitches such as tab switches.
    if (frameTime > 0.25) return;
    this.average += (frameTime - this.average) * 0.04;
    this.settle -= frameTime;
    if (this.settle > 0) return;
    let next = this.scale;
    if (this.average > 1 / 42) next = Math.max(this.min, this.scale * 0.85);
    else if (this.average < 1 / 57) next = Math.min(this.max, this.scale * 1.08);
    if (Math.abs(next - this.scale) < 0.01) return;
    this.scale = next;
    this.settle = next === this.max ? 1 : 4;
    this.apply(next);
  }
}
