/** Plays the opening film (made with Remotion, see film/) over the game while the world loads. */
export class Film {
  private readonly box = document.createElement('div');
  private readonly video = document.createElement('video');
  private done: () => void = () => {};
  private readonly sound: HTMLButtonElement;

  constructor(root: HTMLElement, private readonly source: string) {
    this.box.className = 'film';
    this.box.hidden = true;
    this.video.playsInline = true;
    this.video.preload = 'auto';
    const bar = document.createElement('div');
    this.sound = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Sound on' });
    const skip = Object.assign(document.createElement('button'), { type: 'button', textContent: 'Skip', className: 'go' });
    bar.append(this.sound, skip);
    this.box.append(this.video, bar);
    root.append(this.box);
    this.sound.addEventListener('click', () => this.mute(!this.video.muted));
    skip.addEventListener('click', () => this.end());
    this.video.addEventListener('ended', () => this.end());
    this.video.addEventListener('error', () => this.end());
    window.addEventListener('keydown', (e) => {
      if (this.playing && (e.code === 'Escape' || e.code === 'Enter' || e.code === 'Space') && !(e.target instanceof HTMLButtonElement)) this.end();
    });
  }

  get playing(): boolean {
    return !this.box.hidden;
  }

  private mute(on: boolean): void {
    this.video.muted = on;
    this.sound.textContent = on ? 'Sound on' : 'Sound off';
  }

  /** Browsers block sound before the first click, so the opening run is silent. */
  play(silent: boolean, done: () => void): void {
    this.done = done;
    if (!this.video.src) this.video.src = this.source;
    this.mute(silent);
    this.video.currentTime = 0;
    this.box.hidden = false;
    this.box.classList.remove('out');
    this.video.play().catch(() => this.end());
  }

  private end(): void {
    if (!this.playing || this.box.classList.contains('out')) return;
    this.video.pause();
    this.box.classList.add('out');
    setTimeout(() => (this.box.hidden = true), 500);
    this.done();
  }
}
