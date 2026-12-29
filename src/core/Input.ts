import type { FlightInput } from '../aircraft/FlightModel';

export type Action = 'fire' | 'flares' | 'burst' | 'reset' | 'post' | 'help' | 'invert';

const ACTIONS: Record<string, Action> = {
  Space: 'fire',
  KeyF: 'flares',
  KeyX: 'burst',
  KeyR: 'reset',
  KeyP: 'post',
  KeyH: 'help',
  KeyI: 'invert',
};
const HELD = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'ShiftLeft', 'ShiftRight',
]);

/** Keyboard state plus an analogue channel for touch. Uses physical key codes, so AZERTY works in place. */
export class Input {
  readonly touch = { pitch: 0, roll: 0, boost: false };
  inverted = false;
  private readonly down = new Set<string>();
  private readonly listeners: ((action: Action) => void)[] = [];

  constructor() {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const action = ACTIONS[e.code];
      if (!action && !HELD.has(e.code)) return;
      e.preventDefault();
      if (action) {
        if (!e.repeat) this.trigger(action);
      } else this.down.add(e.code);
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

  read(): FlightInput {
    const pitch = this.axis(['KeyS', 'ArrowDown'], ['KeyW', 'ArrowUp']) || this.touch.pitch;
    return {
      pitch: this.inverted ? -pitch : pitch,
      roll: this.axis(['KeyA', 'ArrowLeft'], ['KeyD', 'ArrowRight']) || this.touch.roll,
      boost: this.down.has('ShiftLeft') || this.down.has('ShiftRight') || this.touch.boost,
    };
  }
}
