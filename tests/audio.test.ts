import { describe, expect, it } from 'vitest';
import { noteMix } from '../src/race/RaceAudio';

const paths = Object.keys(import.meta.glob('../src/assets/sound/*/*.mp3'));
const files = (game: string) => new Set(paths.filter((p) => p.includes(`/${game}/`)).map((p) => p.slice(p.lastIndexOf('/') + 1, -4)));
const code = import.meta.glob<string>(['../src/race/RaceAudio.ts', '../src/audio/FlightAudio.ts'], { query: '?raw', import: 'default', eager: true });

/** Every sound name the code asks for, with numbered families spelled out. */
function asked(path: string): string[] {
  return [...code[path].matchAll(/stage\.(?:hit|loop)\('(\w+)'/g)].map((m) => m[1]);
}

describe('game sound', () => {
  it('keeps the engine at one loudness across the rev range', () => {
    for (let rpm = 3000; rpm <= 12500; rpm += 50) {
      const mix = noteMix(rpm);
      expect(mix.reduce((sum, g) => sum + g * g, 0)).toBeCloseTo(1, 5);
      expect(mix.filter((g) => g > 1e-6).length).toBeLessThanOrEqual(2);
    }
  });

  it('has a file for every sound of the race', () => {
    const have = files('race');
    const need = [...asked('../src/race/RaceAudio.ts'), 'air', 'pulse', 'drive', 'climax', 'turbo', 'skid', 'road', 'wind', 'kerb', 'crowd', 'scrape',
      'gain', 'lost', 'record', 'final', 'win', 'finish', 'pop0', 'pop1', 'crash0', 'crash1', 'crash2', ...[0, 1, 2, 3].flatMap((i) => [`on${i}`, `off${i}`])];
    expect(need.filter((n) => !have.has(n))).toEqual([]);
  });

  it('has a file for every sound of the flight', () => {
    const have = files('flight');
    const need = [...asked('../src/audio/FlightAudio.ts'), 'air', 'pulse', 'battle', 'climax', 'jet', 'burner', 'turbine', 'wind', 'start', 'wave', 'clear', 'win', 'lose', 'down',
      'hit0', 'hit1', 'blast0', 'blast1', 'blast2', 'gun0', 'gun1', 'gun2', 'gun3'];
    expect(need.filter((n) => !have.has(n))).toEqual([]);
  });
});
