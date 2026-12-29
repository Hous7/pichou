import { clamp } from '../core/math';
import type { Action, Input } from '../core/Input';

const RADIUS = 52;

/** Thumb stick and weapon buttons, shown only on touch devices. */
export function mountTouchControls(root: HTMLElement, input: Input): void {
  if (!window.matchMedia('(pointer: coarse)').matches) return;
  const panel = document.createElement('div');
  panel.className = 'touch';
  panel.innerHTML = `
    <div class="stick" aria-label="Flight stick"><i></i></div>
    <div class="pads">
      <button type="button" data-hold="boost">Boost</button>
      <button type="button" data-do="flares">Flares</button>
      <button type="button" data-do="missile">Missile</button>
      <button type="button" data-hold="gun" class="big">Cannon</button>
    </div>
    <div class="extra"><button type="button" data-do="camera">Camera</button><button type="button" data-do="pause">Pause</button></div>`;
  root.append(panel);
  document.body.classList.add('has-touch');

  const stick = panel.querySelector<HTMLElement>('.stick')!;
  const knob = stick.querySelector<HTMLElement>('i')!;
  const move = (e: PointerEvent) => {
    const box = stick.getBoundingClientRect();
    const x = clamp((e.clientX - box.left - box.width / 2) / RADIUS, -1, 1);
    const y = clamp((e.clientY - box.top - box.height / 2) / RADIUS, -1, 1);
    input.touch.roll = -x;
    input.touch.pitch = y;
    knob.style.transform = `translate(${x * RADIUS}px, ${y * RADIUS}px)`;
  };
  const release = () => {
    input.touch.roll = input.touch.pitch = 0;
    knob.style.transform = '';
  };
  stick.addEventListener('pointerdown', (e) => {
    stick.setPointerCapture(e.pointerId);
    move(e);
  });
  stick.addEventListener('pointermove', (e) => {
    if (stick.hasPointerCapture(e.pointerId)) move(e);
  });
  stick.addEventListener('pointerup', release);
  stick.addEventListener('pointercancel', release);

  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-hold]')) {
    const key = b.dataset.hold as 'boost' | 'gun';
    b.addEventListener('pointerdown', (e) => {
      b.setPointerCapture(e.pointerId);
      input.touch[key] = true;
    });
    for (const end of ['pointerup', 'pointercancel']) b.addEventListener(end, () => (input.touch[key] = false));
  }
  for (const b of panel.querySelectorAll<HTMLButtonElement>('[data-do]')) {
    b.addEventListener('click', () => input.trigger(b.dataset.do as Action));
  }
}
