import '@fontsource/saira-condensed/latin-500.css';
import '@fontsource/saira-condensed/latin-700.css';
import '@fontsource/saira-condensed/latin-800.css';
import './race.css';
import { RaceGame } from './RaceGame';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const hud = document.querySelector<HTMLElement>('#hud')!;

async function boot(): Promise<void> {
  // Boards and car numbers are drawn on canvases, so the font must be ready first.
  await Promise.race([
    Promise.all(["500 20px 'Saira Condensed'", "700 20px 'Saira Condensed'", "800 20px 'Saira Condensed'"].map((f) => document.fonts.load(f))),
    new Promise((done) => setTimeout(done, 2500)),
  ]);
  const game = new RaceGame(canvas, hud);
  // `?debug` hands the game object to the console and leaves the loop to the caller.
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { game });
  else game.start();
}

boot().catch((error: unknown) => {
  console.error(error);
  hud.innerHTML = '<div class="fatal"><p>This game needs WebGL 2. Turn on hardware acceleration or try another browser.</p></div>';
});
