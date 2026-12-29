import { SEA_LEVEL_OFFSET } from '../world/heightfield';
import type { NearestLandmark } from '../world/landmarks/LandmarkSystem';
import type { LandmarkSite } from '../world/landmarkSites';

const TEMPLATE = `
<section class="flight" aria-label="Flight data">
  <div class="gauge"><output data-ref="speed">0</output><span>km/h</span></div>
  <div class="gauge"><output data-ref="altitude">0</output><span>m above sea</span></div>
  <div class="minor"><span data-ref="agl"></span><span data-ref="boost" class="boost">Boost</span></div>
</section>
<section class="landmark" aria-label="Nearest landmark">
  <svg data-ref="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 19 21 12 16.5 5 21Z"/></svg>
  <div><strong data-ref="name"></strong><span data-ref="distance"></span></div>
  <div class="visited" data-ref="visited"></div>
</section>
<div class="toast" data-ref="toast" role="status"></div>
<dl class="help" data-ref="help">
  <div><dt>S / ↓</dt><dd>Climb</dd></div>
  <div><dt>W / ↑</dt><dd>Dive</dd></div>
  <div><dt>A D / ← →</dt><dd>Bank</dd></div>
  <div><dt>Shift</dt><dd>Boost</dd></div>
  <div><dt>Space</dt><dd>Rocket and flares</dd></div>
  <div><dt>F</dt><dd>Flares only</dd></div>
  <div><dt>X</dt><dd>Test explosion</dd></div>
  <div><dt>R</dt><dd>Reset</dd></div>
  <div><dt>I</dt><dd>Invert pitch</dd></div>
  <div><dt>P</dt><dd>Post effects</dd></div>
  <div><dt>H</dt><dd>Hide controls</dd></div>
</dl>
<div class="loading" data-ref="loading"><h1>Le Kef</h1><p>Building the highlands</p><progress data-ref="progress" max="1" value="0"></progress></div>`;

type Ref =
  | 'speed' | 'altitude' | 'agl' | 'boost' | 'arrow' | 'name' | 'distance'
  | 'visited' | 'toast' | 'help' | 'loading' | 'progress';

export interface HudFrame {
  /** m/s */
  speed: number;
  y: number;
  clearance: number;
  boosting: boolean;
  nearest: NearestLandmark;
  /** Clockwise angle from the nose to the landmark, radians. */
  bearing: number;
}

export class Hud {
  private readonly refs: Record<Ref, HTMLElement>;
  private toastTimer = 0;

  constructor(root: HTMLElement) {
    root.innerHTML = TEMPLATE;
    this.refs = Object.fromEntries(
      [...root.querySelectorAll<HTMLElement>('[data-ref]')].map((el) => [el.dataset.ref, el]),
    ) as Record<Ref, HTMLElement>;
  }

  private text(ref: Ref, value: string): void {
    const el = this.refs[ref];
    if (el.textContent !== value) el.textContent = value;
  }

  update(f: HudFrame): void {
    this.text('speed', String(Math.round(f.speed * 3.6)));
    this.text('altitude', String(Math.round(f.y + SEA_LEVEL_OFFSET)));
    this.text('agl', `${Math.max(0, Math.round(f.clearance))} m above ground`);
    this.refs.agl.classList.toggle('low', f.clearance < 35);
    this.refs.boost.classList.toggle('on', f.boosting);
    this.text('name', f.nearest.site.name);
    const d = f.nearest.distance;
    this.text('distance', d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);
    this.refs.arrow.style.transform = `rotate(${f.bearing.toFixed(3)}rad)`;
  }

  visited(count: number, total: number): void {
    this.text('visited', `${count} of ${total} visited`);
  }

  announce(site: LandmarkSite): void {
    this.toast(site.name, site.blurb);
  }

  toast(title: string, detail = ''): void {
    const strong = document.createElement('strong');
    strong.textContent = title;
    const span = document.createElement('span');
    span.textContent = detail;
    this.refs.toast.replaceChildren(strong, span);
    this.refs.toast.classList.add('show');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.refs.toast.classList.remove('show'), 4200);
  }

  toggleHelp(): void {
    this.refs.help.classList.toggle('hidden');
  }

  loading(progress: number): void {
    (this.refs.progress as HTMLProgressElement).value = progress;
    this.refs.loading.classList.toggle('done', progress >= 1);
  }
}
