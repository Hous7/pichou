import type { Mission } from '../combat/Mission';
import { SEA_LEVEL_OFFSET } from '../world/heightfield';
import type { NearestLandmark } from '../world/landmarks/LandmarkSystem';
import type { LandmarkSite } from '../world/landmarkSites';
import { Overlay } from './Overlay';

import type { Level } from '../combat/Combat';
export type Screen = 'none' | 'menu' | 'pause' | 'debrief';

const KEYS: [string, string][] = [
  ['S / ↓', 'Climb'], ['W / ↑', 'Dive'], ['A D / ← →', 'Bank'], ['Shift', 'Boost'], ['Space', 'Cannon'], ['F', 'Missile'],
  ['G', 'Flares'], ['C', 'Camera'], ['P', 'Pause'], ['M', 'Sound'], ['N', 'Music'], ['I', 'Invert pitch'], ['R', 'Reset'], ['H', 'Show or hide keys'],
];

const TEMPLATE = `
<div class="cockpit" data-ref="cockpit" hidden>
  <section class="flight" aria-label="Flight data">
    <div class="gauge"><output data-ref="speed">0</output><span>km/h</span></div>
    <div class="gauge"><output data-ref="altitude">0</output><span>m above sea</span></div>
    <div class="minor"><span data-ref="agl"></span><span data-ref="boost" class="chip">Boost</span></div>
  </section>
  <section class="landmark" data-ref="landmark" aria-label="Nearest landmark">
    <svg data-ref="arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 19 21 12 16.5 5 21Z"/></svg>
    <div><strong data-ref="name"></strong><span data-ref="distance"></span></div>
    <div class="visited" data-ref="visited"></div>
  </section>
  <section class="mission" data-ref="mission" aria-label="Mission" hidden>
    <div><span>Wave</span><b data-ref="wave"></b></div>
    <div><span>Raiders</span><b data-ref="enemies"></b></div>
    <div class="wide"><span>Le Kef</span><i class="bar"><i data-ref="city"></i></i></div>
    <div><span>Score</span><b data-ref="score"></b></div>
  </section>
  <section class="arms" data-ref="arms" aria-label="Weapons">
    <div class="hull" data-ref="hullRow"><span>Hull</span><i class="bar"><i data-ref="hull"></i></i><b data-ref="aircraft"></b></div>
    <div><span>Cannon</span><i class="bar"><i data-ref="heat"></i></i></div>
    <div><span>Missiles</span><b class="rounds" data-ref="missiles"></b></div>
    <div><span>Flares</span><b class="rounds" data-ref="flares"></b></div>
  </section>
  <div class="warning" data-ref="warning" role="alert"></div>
  <dl class="help" data-ref="help">${KEYS.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
</div>
<div class="hurt" data-ref="hurt"></div>
<div class="toast" data-ref="toast" role="status"></div>
<section class="menu" data-ref="menu" hidden>
  <div class="card">
    <p class="arabic" lang="ar" dir="rtl">الكاف</p>
    <h1>Le Kef Flight</h1>
    <p class="lede">Raiders are coming for the Kasbah. Take the F-52 up at sunset and hold the sky over the city.</p>
    <div class="choices">
      <button type="button" class="go" data-ref="fight">Defend the city</button>
      <button type="button" data-ref="free">Free flight</button>
      <button type="button" data-ref="film">Watch the film</button>
    </div>
    <fieldset><legend>Raiders</legend><div class="seg">
      <label><input type="radio" name="level" value="cadet"><span>Cadet</span></label>
      <label><input type="radio" name="level" value="veteran"><span>Veteran</span></label>
    </div></fieldset>
    <p class="best" data-ref="best"></p>
  </div>
</section>
<section class="menu small" data-ref="pause" hidden>
  <div class="card"><h2>Paused</h2><div class="choices"><button type="button" class="go" data-ref="resume">Resume</button><button type="button" data-ref="restart">Restart</button><button type="button" data-ref="music"></button><button type="button" data-ref="quit">Main menu</button></div></div>
</section>
<section class="menu small" data-ref="debrief" hidden>
  <div class="card"><h2 data-ref="verdict"></h2><p data-ref="reason"></p><dl class="tally" data-ref="tally"></dl><div class="choices"><button type="button" class="go" data-ref="again">Fly again</button><button type="button" data-ref="home">Main menu</button></div></div>
</section>
<div class="loading" data-ref="loading"><p class="arabic" lang="ar" dir="rtl">الكاف</p><h1>Le Kef Flight</h1><progress data-ref="progress" max="1" value="0" aria-label="Building the highlands"></progress></div>`;

export interface HudFrame {
  /** m/s */
  speed: number;
  y: number;
  clearance: number;
  boosting: boolean;
  nearest: NearestLandmark;
  /** Clockwise angle from the nose to the landmark, radians. */
  bearing: number;
  mission?: Mission;
  enemies: number;
  missiles: number;
  flares: number;
  /** 0..1 */
  heat: number;
  jammed: boolean;
  threat: boolean;
}

export class Hud {
  readonly overlay = new Overlay();
  onFight: () => void = () => {};
  onFree: () => void = () => {};
  onFilm: () => void = () => {};
  onMusic: () => void = () => {};
  onResume: () => void = () => {};
  onRestart: () => void = () => {};
  onQuit: () => void = () => {};
  onLevel: (level: Level) => void = () => {};
  private readonly refs: Record<string, HTMLElement>;
  private toastTimer = 0;

  constructor(private readonly root: HTMLElement) {
    root.innerHTML = TEMPLATE;
    this.refs = Object.fromEntries([...root.querySelectorAll<HTMLElement>('[data-ref]')].map((el) => [el.dataset.ref!, el]));
    this.refs.cockpit.prepend(this.overlay.canvas);
    const click = (ref: string, f: () => void) => this.refs[ref].addEventListener('click', f);
    click('fight', () => this.onFight());
    click('free', () => this.onFree());
    click('film', () => this.onFilm());
    click('music', () => this.onMusic());
    click('resume', () => this.onResume());
    for (const ref of ['restart', 'again']) click(ref, () => this.onRestart());
    for (const ref of ['quit', 'home']) click(ref, () => this.onQuit());
    for (const radio of root.querySelectorAll<HTMLInputElement>('input[name=level]')) {
      radio.addEventListener('change', () => this.onLevel(radio.value as Level));
    }
  }

  setLevel(level: Level): void {
    this.root.querySelector<HTMLInputElement>(`input[value=${level}]`)!.checked = true;
  }

  private text(ref: string, value: string): void {
    const el = this.refs[ref];
    if (el.textContent !== value) el.textContent = value;
  }

  private bar(ref: string, value: number, low = 0.3): void {
    const el = this.refs[ref];
    el.style.transform = `scaleX(${value.toFixed(3)})`;
    el.classList.toggle('low', value < low);
  }

  music(on: boolean): void {
    this.text('music', on ? 'Music on' : 'Music off');
    this.refs.music.setAttribute('aria-pressed', String(on));
  }

  show(screen: Screen, flying: boolean, fighting = false): void {
    for (const s of ['menu', 'pause', 'debrief']) this.refs[s].hidden = s !== screen;
    this.refs.cockpit.hidden = !flying;
    this.refs.mission.hidden = !fighting;
    this.refs.hullRow.hidden = !fighting;
    this.refs.landmark.hidden = fighting;
    const first = screen !== 'none' && this.refs[screen].querySelector<HTMLElement>('.go');
    if (first) first.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  best(score: number): void {
    this.text('best', score ? `Best score ${score.toLocaleString('en-US')}` : '');
  }

  update(f: HudFrame): void {
    this.text('speed', String(Math.round(f.speed * 3.6)));
    this.text('altitude', String(Math.round(f.y + SEA_LEVEL_OFFSET)));
    this.text('agl', `${Math.max(0, Math.round(f.clearance))} m above ground`);
    this.refs.agl.classList.toggle('low', f.clearance < 35);
    this.refs.boost.classList.toggle('on', f.boosting);
    this.text('missiles', '▮'.repeat(f.missiles) + '▯'.repeat(6 - f.missiles));
    this.text('flares', '▮'.repeat(f.flares) + '▯'.repeat(4 - f.flares));
    this.bar('heat', 1 - f.heat);
    this.refs.heat.classList.toggle('low', f.jammed);
    this.text('warning', f.threat ? 'Missile. Drop flares' : f.clearance < 45 && f.speed > 0 ? 'Pull up' : '');

    const m = f.mission;
    if (m) {
      this.text('wave', `${Math.min(5, m.wave + 1)}/5`);
      this.text('enemies', String(f.enemies));
      this.text('score', m.score.toLocaleString('en-US') + (m.combo > 1 ? ` ×${m.combo}` : ''));
      this.bar('city', m.city / 100);
      this.bar('hull', m.hull / 100);
      this.text('aircraft', `${m.aircraft} left`);
    } else {
      this.text('name', f.nearest.site.name);
      const d = f.nearest.distance;
      this.text('distance', d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1)} km`);
      this.refs.arrow.style.transform = `rotate(${f.bearing.toFixed(3)}rad)`;
    }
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
    this.toastTimer = window.setTimeout(() => this.refs.toast.classList.remove('show'), 3400);
  }

  /** Red edge flash when the aircraft takes a hit. */
  hurt(): void {
    const el = this.refs.hurt;
    el.classList.remove('on');
    void el.offsetWidth;
    el.classList.add('on');
  }

  debrief(m: Mission, record: boolean): void {
    this.text('verdict', m.phase === 'won' ? 'Le Kef is safe' : 'The city fell silent');
    const reached = `You reached wave ${Math.min(5, m.wave + 1)} of 5.`;
    this.text('reason', m.phase === 'won' ? 'All five waves are down.' : m.city === 0 ? `The Kasbah has fallen. ${reached}` : `You have no aircraft left. ${reached}`);
    const minutes = `${Math.floor(m.time / 60)}:${String(Math.floor(m.time % 60)).padStart(2, '0')}`;
    const rows: [string, string][] = [
      ['Score', m.score.toLocaleString('en-US') + (record ? ', a new best' : '')],
      ['Raiders down', String(m.kills)],
      ['City', `${Math.round(m.city)}%`],
      ['Time', minutes],
    ];
    this.refs.tally.replaceChildren(
      ...rows.map(([k, v]) => {
        const row = document.createElement('div');
        row.append(Object.assign(document.createElement('dt'), { textContent: k }), Object.assign(document.createElement('dd'), { textContent: v }));
        return row;
      }),
    );
  }

  toggleHelp(): void {
    this.refs.help.classList.toggle('hidden');
  }

  hideHelp(): void {
    this.refs.help.classList.add('hidden');
  }

  loading(progress: number): void {
    (this.refs.progress as HTMLProgressElement).value = progress;
    this.refs.loading.classList.toggle('done', progress >= 1);
  }
}
