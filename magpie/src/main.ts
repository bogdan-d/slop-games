import '@fontsource/jacquard-24/latin-400.css';
import '@fontsource-variable/saira/wdth.css';
import './style.css';
import { Game } from './game.ts';

const canvas = document.querySelector('canvas')!;
const ui = document.querySelector<HTMLElement>('#ui')!;

try {
  const game = new Game(canvas, ui);
  // A handle for poking at the game from the console while developing.
  if (import.meta.env.DEV) Object.assign(window, { game });
  await game.start();
} catch (error) {
  console.error(error);
  ui.innerHTML = '<section class="screen"><h1>Grounded</h1><p>Magpie needs WebGL 2. Turn on hardware acceleration in your browser settings, or try another browser.</p></section>';
}
