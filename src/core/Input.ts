import type { FlightInput } from '../aircraft/FlightModel';

export type Action = 'missile' | 'flares' | 'burst' | 'reset' | 'post' | 'help' | 'invert' | 'camera' | 'pause' | 'mute' | 'music';

export interface PilotInput extends FlightInput {
  gun: boolean;
}

const ACTIONS: Record<string, Action> = {
  KeyF: 'missile', KeyG: 'flares', KeyX: 'burst', KeyR: 'reset', KeyO: 'post', KeyH: 'help', KeyI: 'invert',
  KeyC: 'camera', KeyP: 'pause', Escape: 'pause', KeyM: 'mute', KeyN: 'music',
};
const HELD = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space',
]);
/** Standard gamepad buttons that act once per press. */
const BUTTONS: Record<number, Action> = { 2: 'missile', 1: 'flares', 3: 'camera', 9: 'pause' };

/** Keyboard, gamepad and touch. Uses physical key codes, so AZERTY works in place. */
export class Input {
  readonly touch = { pitch: 0, roll: 0, boost: false, gun: false };
  inverted = false;
  private readonly down = new Set<string>();
  private readonly pressed = new Set<number>();
  private readonly listeners: ((action: Action) => void)[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const inMenu = e.target instanceof HTMLElement && e.target.closest('button, input, .menu');
      const action = ACTIONS[e.code];
      if (action) {
        if (!e.repeat) this.trigger(action);
        return;
      }
      if (!HELD.has(e.code) || inMenu) return;
      e.preventDefault();
      this.down.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.down.delete(e.code));
    window.addEventListener('blur', () => this.down.clear());
  }

  onAction(listener: (action: Action) => void): void {
    this.listeners.push(listener);
  }

  trigger(action: Action): void {
    for (const l of this.listeners) l(action);
  }

  private axis(positive: string[], negative: string[]): number {
    const held = (codes: string[]) => Number(codes.some((c) => this.down.has(c)));
    return held(positive) - held(negative);
  }

  read(): PilotInput {
    let pitch = this.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) || this.touch.pitch;
    let roll = this.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) || this.touch.roll;
    let boost = this.down.has('ShiftLeft') || this.down.has('ShiftRight') || this.touch.boost;
    let gun = this.down.has('Space') || this.touch.gun;

    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    if (pad) {
      const bend = (v = 0) => (Math.abs(v) < 0.1 ? 0 : Math.sign(v) * ((Math.abs(v) - 0.1) / 0.9) ** 1.4);
      const held = (i: number) => (pad.buttons[i]?.value ?? 0) > 0.4;
      roll ||= -bend(pad.axes[0]);
      pitch ||= bend(pad.axes[1]);
      boost ||= held(6) || held(4);
      gun ||= held(7) || held(0);
      for (const [index, action] of Object.entries(BUTTONS)) {
        const i = Number(index);
        if (held(i) && !this.pressed.has(i)) this.trigger(action);
        if (held(i)) this.pressed.add(i);
        else this.pressed.delete(i);
      }
    }
    return { pitch: this.inverted ? -pitch : pitch, roll, boost, gun };
  }
}
