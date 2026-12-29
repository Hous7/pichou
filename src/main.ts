import './style.css';
import { Game } from './core/Game';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const hud = document.querySelector<HTMLElement>('#hud')!;

try {
  const game = new Game(canvas, hud);
  // `?debug` hands the game object to the console and leaves the loop to the caller.
  if (new URLSearchParams(location.search).has('debug')) Object.assign(window, { game });
  else game.start();
} catch (error) {
  console.error(error);
  hud.innerHTML = '<div class="fatal"><p>This game needs WebGL 2. Turn on hardware acceleration or try another browser.</p></div>';
}
