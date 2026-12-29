import { clamp } from '../core/math';
import type { DriverInput } from './CarPhysics';

export type RaceAction = 'camera' | 'reset' | 'pause' | 'mute' | 'music' | 'help' | 'shiftUp' | 'shiftDown' | 'post';

const KEYS: Record<string, RaceAction> = {
  KeyC: 'camera', KeyR: 'reset', KeyP: 'pause', Escape: 'pause', KeyM: 'mute', KeyN: 'music', KeyH: 'help', KeyE: 'shiftUp', KeyQ: 'shiftDown', KeyO: 'post',
};
/** Standard gamepad buttons that act once per press. */
const BUTTONS: Record<number, RaceAction> = { 3: 'camera', 4: 'shiftDown', 5: 'shiftUp', 8: 'reset', 9: 'pause' };
const HELD = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyB']);

/** Keyboard, gamepad and touch, merged into one driver input. */
export class RaceInput {
  readonly touch = { active: false, steer: 0, brake: 0, ers: false, drs: false };
  lookBack = false;
  private readonly down = new Set<string>();
  private readonly pressed = new Set<number>();
  private readonly listeners: ((a: RaceAction) => void)[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const typing = e.target instanceof HTMLElement && e.target.closest('button, input, select, .menu');
      if (KEYS[e.code] && !e.repeat) this.trigger(KEYS[e.code]);
      if (!HELD.has(e.code) || typing) return;
      this.down.add(e.code);
      e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  onAction(f: (a: RaceAction) => void): void {
    this.listeners.push(f);
  }

  trigger(a: RaceAction): void {
    for (const f of this.listeners) f(a);
  }

  read(): DriverInput {
    const key = (...codes: string[]) => (codes.some((c) => this.down.has(c)) ? 1 : 0);
    const out: DriverInput = {
      throttle: key('ArrowUp', 'KeyW'),
      brake: key('ArrowDown', 'KeyS'),
      steer: key('ArrowRight', 'KeyD') - key('ArrowLeft', 'KeyA'),
      ers: key('ShiftLeft', 'ShiftRight') > 0,
      drs: key('Space') > 0,
    };
    this.lookBack = key('KeyB') > 0;

    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    if (pad) {
      const held = (i: number) => pad.buttons[i]?.value ?? 0;
      const x = pad.axes[0] ?? 0;
      // Small dead zone, then a soft curve for fine steering.
      const bent = Math.abs(x) < 0.08 ? 0 : Math.sign(x) * ((Math.abs(x) - 0.08) / 0.92) ** 1.5;
      out.steer = clamp(out.steer + bent + held(15) - held(14), -1, 1);
      out.throttle = Math.max(out.throttle, held(7));
      out.brake = Math.max(out.brake, held(6));
      out.ers ||= held(0) > 0.5;
      out.drs ||= held(2) > 0.5;
      this.lookBack ||= held(1) > 0.5;
      for (const [index, action] of Object.entries(BUTTONS)) {
        const i = Number(index);
        if (held(i) > 0.5) {
          if (!this.pressed.has(i)) this.trigger(action);
          this.pressed.add(i);
        } else this.pressed.delete(i);
      }
    }

    if (this.touch.active) {
      // On phones the car accelerates by itself. You steer and brake.
      out.steer = clamp(out.steer + this.touch.steer, -1, 1);
      out.brake = Math.max(out.brake, this.touch.brake);
      out.throttle = Math.max(out.throttle, out.brake > 0 ? 0 : 1);
      out.ers ||= this.touch.ers;
      out.drs ||= this.touch.drs;
    }
    return out;
  }
}
