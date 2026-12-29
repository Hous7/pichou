import { clamp } from '../core/math';
import { circuit, START_S } from './circuit';
import { MAX_RPM } from './CarPhysics';
import { formatTime, LIGHT_COUNT, type Entrant, type Mode, type RaceDirector } from './RaceDirector';

export interface Settings {
  mode: Mode;
  laps: number;
  rivals: 'rookie' | 'pro' | 'legend';
  help: 'full' | 'some' | 'none';
  gears: 'auto' | 'manual';
}

const DEFAULTS: Settings = { mode: 'race', laps: 3, rivals: 'rookie', help: 'some', gears: 'auto' };
const STORE = 'kef-gp-settings';

const CHOICES: { key: keyof Settings; label: string; options: [string | number, string][] }[] = [
  { key: 'mode', label: 'Event', options: [['race', 'Race'], ['trial', 'Time trial']] },
  { key: 'laps', label: 'Laps', options: [[3, '3'], [5, '5'], [10, '10']] },
  { key: 'rivals', label: 'Rivals', options: [['rookie', 'Rookie'], ['pro', 'Pro'], ['legend', 'Legend']] },
  { key: 'help', label: 'Driving help', options: [['full', 'Steer + brake'], ['some', 'Light steering'], ['none', 'Off']] },
  { key: 'gears', label: 'Gears', options: [['auto', 'Automatic'], ['manual', 'Manual']] },
];

const KEYS: [string, string][] = [
  ['W / ↑', 'Accelerate'], ['S / ↓', 'Brake, reverse'], ['A D / ← →', 'Steer'], ['Shift', 'Battery boost'], ['Space', 'Open rear wing'],
  ['C', 'Camera'], ['B', 'Look back'], ['Q E', 'Shift gears'], ['R', 'Back to track'], ['P', 'Pause'], ['M', 'Sound'], ['N', 'Music'], ['H', 'Hide this list'],
];

export function loadStore<T>(key: string): Partial<T> {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<T>;
  } catch {
    return {};
  }
}
export function saveStore(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private windows refuse storage. The game still runs.
  }
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

export interface HudFrame {
  speed: number;
  gear: number;
  rpm: number;
  throttle: number;
  brake: number;
  battery: number;
  ers: boolean;
  drsOpen: boolean;
  drsAllowed: boolean;
}

export class RaceHud {
  readonly settings: Settings = { ...DEFAULTS, ...loadStore<Settings>(STORE) };
  onStart: () => void = () => {};
  onResume: () => void = () => {};
  onQuit: () => void = () => {};
  onFilm: () => void = () => {};
  onMusic: () => void = () => {};
  private readonly el: Record<string, HTMLElement> = {};
  private readonly text = new Map<HTMLElement, string>();
  private readonly dots = new Map<Entrant, SVGCircleElement>();
  private readonly rows = new Map<Entrant, HTMLElement>();
  private toastTimer = 0;

  constructor(root: HTMLElement) {
    const pick = CHOICES.map(
      (c) => `<fieldset data-key="${c.key}"><legend>${c.label}</legend><div class="seg">${c.options
        .map(([v, name]) => `<label><input type="radio" name="${c.key}" value="${v}" ${String(this.settings[c.key]) === String(v) ? 'checked' : ''}><span>${name}</span></label>`)
        .join('')}</div></fieldset>`,
    ).join('');
    root.innerHTML = `
      <div class="race" id="race" hidden>
        <ol class="tower" id="tower"></ol>
        <div class="timing">
          <div class="lap"><span id="lapWord">Lap</span> <b id="lap"></b></div>
          <dl>
            <div><dt>Current</dt><dd id="current"></dd></div>
            <div><dt>Last</dt><dd id="last"></dd></div>
            <div><dt>Best</dt><dd id="best"></dd></div>
          </dl>
          <svg class="map" id="map" aria-hidden="true"></svg>
        </div>
        <div class="dash">
          <div class="revs" id="revs">${'<i></i>'.repeat(15)}</div>
          <div class="cluster">
            <div class="pedals"><i id="brake"></i><i id="throttle"></i></div>
            <div class="gear" id="gear"></div>
            <div class="speed"><b id="speed"></b><span>km/h</span></div>
          </div>
          <div class="energy"><span id="drs" class="tag">Wing</span><div class="battery" id="battery"><i id="charge"></i></div><span id="ers" class="tag">Boost</span></div>
        </div>
        <dl class="keys" id="keys">${KEYS.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>
        <div class="lights" id="lights" hidden>${'<i></i>'.repeat(LIGHT_COUNT)}</div>
        <div class="corner" id="corner"></div>
        <div class="toast" id="toast" role="status"></div>
      </div>
      <section class="menu" id="menu" hidden>
        <div class="card">
          <p class="where" lang="ar" dir="rtl">الكاف</p>
          <h1>Grand Prix du&nbsp;Kef</h1>
          <p class="lede">${(circuit.length / 1000).toFixed(2)} km of city streets: down the avenue, up round the Kasbah and back through the medina.</p>
          <form id="setup">${pick}<p class="record" id="record"></p><button type="submit" class="go">Start</button><button type="button" id="film">Watch the film</button></form>
        </div>
      </section>
      <section class="menu small" id="pause" hidden>
        <div class="card"><h2>Paused</h2><div class="acts"><button type="button" class="go" id="resume">Resume</button><button type="button" id="restart">Restart</button><button type="button" id="music"></button><button type="button" id="quit">Main menu</button></div></div>
      </section>
      <section class="menu small" id="results" hidden>
        <div class="card"><h2 id="resultTitle"></h2><div class="scroll"><table><thead><tr><th>Pos</th><th>Driver</th><th>Time</th><th>Best lap</th></tr></thead><tbody id="resultRows"></tbody></table></div><div class="acts"><button type="button" class="go" id="again">Race again</button><button type="button" id="toMenu">Main menu</button></div></div>
      </section>
      <div class="loading" id="loading"><p lang="ar" dir="rtl">الكاف</p><h1>Grand Prix du&nbsp;Kef</h1><progress id="progress" max="1" value="0" aria-label="Building the city"></progress></div>`;
    for (const node of root.querySelectorAll<HTMLElement>('[id]')) this.el[node.id] = node;

    const form = this.el.setup as HTMLFormElement;
    const sync = () => {
      const data = new FormData(form);
      const s = this.settings as unknown as Record<string, unknown>;
      for (const { key } of CHOICES) {
        const v = data.get(key);
        if (v !== null) s[key] = key === 'laps' ? Number(v) : v;
      }
      const trial = this.settings.mode === 'trial';
      for (const key of ['laps', 'rivals']) (form.querySelector(`[data-key=${key}]`) as HTMLFieldSetElement).classList.toggle('off', trial);
      saveStore(STORE, this.settings);
    };
    form.addEventListener('change', sync);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      sync();
      this.onStart();
    });
    sync();
    const click = (id: string, f: () => void) => this.el[id].addEventListener('click', f);
    click('film', () => this.onFilm());
    click('music', () => this.onMusic());
    click('resume', () => this.onResume());
    click('restart', () => this.onStart());
    click('again', () => this.onStart());
    click('quit', () => this.onQuit());
    click('toMenu', () => this.onQuit());
    this.drawMap();
  }

  private set(id: string, value: string): void {
    const node = this.el[id];
    if (this.text.get(node) === value) return;
    this.text.set(node, value);
    node.textContent = value;
  }

  loading(progress: number): void {
    (this.el.progress as HTMLProgressElement).value = progress;
    if (progress >= 1) {
      this.el.loading.classList.add('done');
      setTimeout(() => this.el.loading.remove(), 800);
    }
  }

  show(screen: 'menu' | 'race' | 'pause' | 'results', record = 0): void {
    this.el.race.hidden = screen === 'menu';
    this.el.menu.hidden = screen !== 'menu';
    this.el.pause.hidden = screen !== 'pause';
    this.el.results.hidden = screen !== 'results';
    this.el.race.classList.toggle('behind', screen === 'results');
    if (screen === 'menu') this.set('record', record ? `Your best lap: ${formatTime(record)}` : '');
    const focus = { menu: '.go', pause: '#resume', results: '#again', race: '' }[screen];
    if (focus) this.el[screen].querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
    else if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }

  /** Keeps keys and screen readers off the menu while the film covers it. */
  cover(on: boolean): void {
    this.el.menu.inert = on;
    if (!on) this.el.menu.querySelector<HTMLElement>('.go')?.focus({ preventScroll: true });
  }

  music(on: boolean): void {
    this.el.music.textContent = on ? 'Music on' : 'Music off';
    this.el.music.setAttribute('aria-pressed', String(on));
  }

  toggleKeys(): void {
    this.el.keys.classList.toggle('hidden');
  }

  hideKeys(): void {
    this.el.keys.classList.add('hidden');
  }

  private drawMap(): void {
    const map = this.el.map as unknown as SVGSVGElement;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    let path = '';
    for (let i = 0; i < circuit.count; i += 6) {
      const x = circuit.x[i];
      const z = circuit.z[i];
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      z0 = Math.min(z0, z);
      z1 = Math.max(z1, z);
      path += `${path ? 'L' : 'M'}${x.toFixed(1)} ${z.toFixed(1)}`;
    }
    const m = 40;
    map.setAttribute('viewBox', `${x0 - m} ${z0 - m} ${x1 - x0 + 2 * m} ${z1 - z0 + 2 * m}`);
    const at = circuit.at(START_S);
    const nx = Math.cos(at.heading) * 30;
    const nz = -Math.sin(at.heading) * 30;
    map.innerHTML = `<path class="edge" d="${path}Z"/><path class="lane" d="${path}Z"/><path class="line" d="M${at.x - nx} ${at.z - nz}L${at.x + nx} ${at.z + nz}"/><g></g>`;
  }

  begin(director: RaceDirector): void {
    const dots = this.el.map.querySelector('g')!;
    dots.replaceChildren();
    this.dots.clear();
    this.rows.clear();
    this.el.tower.replaceChildren();
    this.el.tower.hidden = director.mode === 'trial';
    for (const e of [...director.entrants].reverse()) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('r', e.isPlayer ? '26' : '18');
      c.setAttribute('fill', hex(e.team.main));
      c.setAttribute('class', e.isPlayer ? 'me' : '');
      dots.append(c);
      this.dots.set(e, c);
    }
    for (const e of director.order) {
      const row = document.createElement('li');
      row.className = e.isPlayer ? 'me' : '';
      row.innerHTML = `<b></b><i style="background:${hex(e.team.main)}"></i><span>${e.team.code}</span><em></em>`;
      this.el.tower.append(row);
      this.rows.set(e, row);
    }
    this.set('corner', '');
    this.el.toast.classList.remove('show');
  }

  lights(count: number, visible: boolean): void {
    this.el.lights.hidden = !visible;
    [...this.el.lights.children].forEach((n, i) => n.classList.toggle('on', i < count));
  }

  frame(f: HudFrame, director: RaceDirector, record: number): void {
    const me = director.player;
    this.set('speed', String(Math.round(f.speed * 3.6)));
    this.set('gear', f.speed < 0.5 && director.phase !== 'racing' ? 'N' : String(f.gear));
    const lit = Math.round(clamp((f.rpm / MAX_RPM - 0.62) / 0.36, 0, 1) * 15);
    [...this.el.revs.children].forEach((n, i) => n.classList.toggle('on', i < lit));
    this.el.throttle.style.transform = `scaleY(${f.throttle.toFixed(2)})`;
    this.el.brake.style.transform = `scaleY(${f.brake.toFixed(2)})`;
    this.el.charge.style.transform = `scaleX(${f.battery.toFixed(3)})`;
    this.el.battery.classList.toggle('low', f.battery < 0.15);
    this.el.ers.classList.toggle('on', f.ers);
    this.el.drs.className = `tag ${f.drsOpen ? 'on' : f.drsAllowed ? 'ready' : ''}`;

    const trial = director.mode === 'trial';
    this.set('lap', trial ? String(Math.max(1, me.laps + 1)) : `${Math.min(director.laps, me.laps + 1)}/${director.laps}`);
    this.set('current', me.progress < 0 && trial ? '0:00.000' : formatTime(director.lapTime(me)).slice(0, -2));
    this.set('last', formatTime(me.lastLap));
    this.set('best', formatTime(trial && record ? Math.min(record, me.bestLap) : me.bestLap));

    for (const [e, dot] of this.dots) {
      const i = circuit.indexAt(e.car.s);
      dot.setAttribute('cx', circuit.x[i].toFixed(1));
      dot.setAttribute('cy', circuit.z[i].toFixed(1));
    }
  }

  /** The running order. Called a few times a second. */
  tower(director: RaceDirector): void {
    if (director.mode === 'trial') return;
    director.order.forEach((e, i) => {
      const row = this.rows.get(e)!;
      if (this.el.tower.children[i] !== row) this.el.tower.insertBefore(row, this.el.tower.children[i]);
      row.children[0].textContent = String(i + 1);
      const ahead = director.order[i - 1];
      const gap = !director.running || director.time < 3 ? '' : e.finishTime && i === 0 ? 'Winner' : i === 0 ? 'Leader' : `+${director.gapBetween(ahead, e).toFixed(1)}`;
      row.children[3].textContent = gap;
    });
  }

  corner(name: string): void {
    this.set('corner', name);
    const node = this.el.corner;
    node.classList.remove('show');
    void node.offsetWidth;
    node.classList.add('show');
  }

  toast(title: string, detail = '', tone = ''): void {
    const node = this.el.toast;
    node.replaceChildren(Object.assign(document.createElement('strong'), { textContent: title }));
    if (detail) node.append(Object.assign(document.createElement('span'), { textContent: detail }));
    node.className = `toast show ${tone}`;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => node.classList.remove('show'), 2400);
  }

  results(director: RaceDirector): void {
    const place = director.position(director.player);
    this.set('resultTitle', place === 1 ? 'You won in Le Kef' : `You finished P${place}`);
    const leader = director.order[0];
    this.el.resultRows.replaceChildren(
      ...director.order.map((e, i) => {
        const tr = document.createElement('tr');
        tr.className = e.isPlayer ? 'me' : '';
        const time = i === 0 ? formatTime(e.finishTime) : e.finishTime ? `+${(e.finishTime - leader.finishTime).toFixed(3)}` : 'On track';
        const cells = [String(i + 1), `${e.team.driver}, ${e.team.name}`, time, formatTime(e.bestLap)];
        cells.forEach((c, k) => {
          const td = document.createElement('td');
          td.textContent = c;
          if (k === 3 && e.bestLap === director.fastest) td.className = 'purple';
          if (k === 1) td.style.setProperty('--team', hex(e.team.main));
          tr.append(td);
        });
        return tr;
      }),
    );
  }

  /** Steering pad and buttons for touch screens. */
  mountTouch(touch: { active: boolean; steer: number; brake: number; ers: boolean; drs: boolean }, act: (a: 'pause' | 'camera' | 'reset') => void): void {
    if (!window.matchMedia('(pointer: coarse)').matches) return;
    touch.active = true;
    document.body.classList.add('has-touch');
    const pad = document.createElement('div');
    pad.className = 'touch';
    pad.innerHTML = `<div class="wheel" aria-label="Steering"><i></i></div>
      <div class="pads"><button type="button" data-hold="ers">Boost</button><button type="button" data-hold="drs">Wing</button><button type="button" data-hold="brake" class="big">Brake</button></div>
      <div class="corners"><button type="button" data-act="camera">Camera</button><button type="button" data-act="reset">Reset</button><button type="button" data-act="pause">Pause</button></div>`;
    this.el.race.append(pad);
    const wheel = pad.querySelector<HTMLElement>('.wheel')!;
    const knob = wheel.querySelector<HTMLElement>('i')!;
    const move = (e: PointerEvent) => {
      const b = wheel.getBoundingClientRect();
      const x = clamp((e.clientX - b.left - b.width / 2) / (b.width * 0.36), -1, 1);
      touch.steer = Math.sign(x) * Math.abs(x) ** 1.4;
      knob.style.transform = `translateX(${x * b.width * 0.32}px)`;
    };
    const free = () => {
      touch.steer = 0;
      knob.style.transform = '';
    };
    wheel.addEventListener('pointerdown', (e) => {
      wheel.setPointerCapture(e.pointerId);
      move(e);
    });
    wheel.addEventListener('pointermove', (e) => wheel.hasPointerCapture(e.pointerId) && move(e));
    wheel.addEventListener('pointerup', free);
    wheel.addEventListener('pointercancel', free);
    for (const b of pad.querySelectorAll<HTMLButtonElement>('[data-hold]')) {
      const set = (on: boolean) => {
        if (b.dataset.hold === 'brake') touch.brake = on ? 1 : 0;
        else touch[b.dataset.hold as 'ers' | 'drs'] = on;
      };
      b.addEventListener('pointerdown', (e) => {
        b.setPointerCapture(e.pointerId);
        set(true);
      });
      for (const end of ['pointerup', 'pointercancel']) b.addEventListener(end, () => set(false));
    }
    for (const b of pad.querySelectorAll<HTMLButtonElement>('[data-act]')) {
      b.addEventListener('click', () => act(b.dataset.act as 'pause' | 'camera' | 'reset'));
    }
  }
}
