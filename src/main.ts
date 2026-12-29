import '@fontsource/saira-condensed/latin-500.css';
import '@fontsource/saira-condensed/latin-700.css';
import '@fontsource/saira-condensed/latin-800.css';
import './style.css';
import { loadModels } from './aircraft/models';
import { Game } from './core/Game';
import { Film } from './ui/Film';
import { Hud } from './ui/Hud';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const root = document.querySelector<HTMLElement>('#hud')!;
const FILM_SEEN = 'kef.flight.film';

/** True once per browser. Without storage the film waits behind its button. */
function firstVisit(): boolean {
  try {
    if (localStorage.getItem(FILM_SEEN)) return false;
    localStorage.setItem(FILM_SEEN, '1');
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

async function boot(): Promise<void> {
  const debug = new URLSearchParams(location.search).has('debug');
  const hud = new Hud(root);
  const film = new Film(root, `${import.meta.env.BASE_URL}film/le-kef-flight.mp4`);
  hud.loading(0.05);
  if (!debug && firstVisit()) film.play(true, () => {});
  const models = await loadModels();
  hud.loading(0.15);
  const game = new Game(canvas, hud, film, models);
  // `?debug` hands the game object to the console and leaves the loop to the caller.
  if (debug) Object.assign(window, { game });
  else game.start();
}

boot().catch((error: unknown) => {
  console.error(error);
  root.innerHTML = '<div class="fatal"><p>The game did not start. It needs WebGL 2: turn on hardware acceleration or try another browser.</p></div>';
});
