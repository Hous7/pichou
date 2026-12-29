import '@fontsource/saira-condensed/latin-500.css';
import '@fontsource/saira-condensed/latin-700.css';
import '@fontsource/saira-condensed/latin-800.css';
import './race.css';
import { Film } from '../ui/Film';
import { loadCar } from './CarGrid';
import { RaceGame } from './RaceGame';
import { RaceHud } from './RaceHud';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const root = document.querySelector<HTMLElement>('#hud')!;
const FILM_SEEN = 'kef.race.film';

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
  const hud = new RaceHud(root);
  const film = new Film(root, `${import.meta.env.BASE_URL}film/grand-prix-du-kef.mp4`);
  hud.loading(0.03);
  const car = loadCar();
  // Boards and car numbers are drawn on canvases, so the font must be ready first.
  await Promise.race([
    Promise.all(["500 20px 'Saira Condensed'", "700 20px 'Saira Condensed'", "800 20px 'Saira Condensed'"].map((f) => document.fonts.load(f))),
    new Promise((done) => setTimeout(done, 2500)),
  ]);
  const game = new RaceGame(canvas, hud, await car, film);
  // `?debug` hands the game object to the console and leaves the loop to the caller.
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { game });
  else {
    if (firstVisit()) game.watchFilm(true);
    game.start();
  }
}

boot().catch((error: unknown) => {
  console.error(error);
  root.innerHTML = '<div class="fatal"><p>This game needs WebGL 2. Turn on hardware acceleration or try another browser.</p></div>';
});
