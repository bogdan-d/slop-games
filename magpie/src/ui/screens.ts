import { bestScores, reached, type Run, saveLessons, saveSettings, settings } from '../core/settings.ts';
import type { Quality } from '../core/stage.ts';
import { SECTORS } from '../play/sectors.ts';

type Act = 'fly' | 'carryOn' | 'resume' | 'again' | 'leave' | 'settings' | 'controls' | 'back' | 'full' | 'teach';
export interface Actions {
  /** Start a new run at this sector. */
  fly(sector: number): void;
  /** Pick up the saved run. */
  carryOn(): void;
  resume(): void;
  /** Back to the last checkpoint. */
  again(): void;
  leave(): void;
  /** The last choice was made with a gamepad (or not). */
  device(pad: boolean): void;
  /** A setting changed. */
  changed(): void;
  sound(name: 'uiMove' | 'uiPick' | 'uiBack'): void;
}

const CONTROLS: [what: string, mouse: string, pad: string][] = [
  ['Look and aim', 'Mouse', 'Right stick'],
  ['Fly', 'W A S D', 'Left stick'],
  ['Fire', 'Left button', 'RT'],
  ['Slow time and lock on, let go to launch', 'Hold right button', 'Hold LT'],
  ['Dodge, hold to boost', 'Shift or Space', 'A'],
  ['Talon: grab a rock, press again to throw it', 'E', 'RB'],
  ['Shriek: stun everything near', 'F', 'B'],
  ['Singularity: throw a black hole', 'G', 'Y'],
  ['Change weapon', '1 2 3 4 or wheel', 'D-pad'],
  ['Turn to the marker', 'Tab', 'LB'],
  ['Pause', 'Esc or P', 'Start'],
];

const button = (act: Act, text: string, main = false): string => `<button data-act="${act}"${main ? ' class="main"' : ''}>${text}</button>`;
const commas = (n: number): string => n.toLocaleString('en-US');
const rhyme = (reached: number, pick: boolean): string =>
  `<ol class="rhyme">${SECTORS.map((s, i) => {
    const text = `${s.number} ${s.line}`;
    return `<li class="${i <= reached ? 'known' : ''}">${pick && i <= reached ? `<button data-sector="${i}">${text}</button>` : text}</li>`;
  }).join('')}</ol>`;

/** Every menu. One is open at a time; `hide` returns to the game. */
export class Screens {
  private readonly root: HTMLElement;
  private readonly actions: Actions;
  private back: () => void = () => {};
  private padWas = 0;

  constructor(parent: HTMLElement, actions: Actions) {
    this.actions = actions;
    this.root = document.createElement('div');
    this.root.className = 'screens';
    parent.append(this.root);
    this.root.addEventListener('click', (e) => {
      if (e.isTrusted) this.actions.device(false);
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act],[data-sector]');
      if (!el) return;
      const act = el.dataset.act as Act | undefined;
      this.actions.sound(act === 'back' || act === 'leave' ? 'uiBack' : 'uiPick');
      if (el.dataset.sector) return this.actions.fly(Number(el.dataset.sector));
      if (act === 'fly') return this.actions.fly(0);
      if (act === 'settings') return this.settings();
      if (act === 'controls') return this.controls();
      if (act === 'back') return this.back();
      if (act === 'full') return void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
      if (act === 'teach') return void (saveLessons([]), this.actions.changed(), (el.textContent = 'Hints will show again'));
      if (act) this.actions[act]();
    });
    this.root.addEventListener('focusin', () => this.actions.sound('uiMove'));
    this.root.addEventListener('pointerover', (e) => (e.target as HTMLElement).closest('button')?.focus({ preventScroll: true }));
    this.root.addEventListener('input', (e) => this.change(e.target as HTMLInputElement));
    addEventListener('keydown', (e) => {
      if (!this.isOpen) return;
      if (e.code === 'Escape') {
        // Held down since it opened this menu.
        if (e.repeat) return;
        const out = this.root.querySelector<HTMLElement>('[data-act="back"],[data-act="resume"]');
        if (!out) return;
        e.preventDefault();
        this.actions.device(false);
        out.click();
      } else if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
        if (e.target instanceof HTMLInputElement && e.target.type === 'radio') return;
        e.preventDefault();
        this.step(e.code === 'ArrowDown' ? 1 : -1);
      }
    });
  }

  get isOpen(): boolean {
    return this.root.childElementCount > 0;
  }

  private open(name: string, html: string, back: () => void = () => {}): void {
    this.back = back;
    this.root.innerHTML = `<section class="screen ${name}">${html}</section>`;
    (this.root.querySelector<HTMLElement>('.main') ?? this.root.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  }

  hide(): void {
    this.root.replaceChildren();
  }

  /** Moves focus through the open menu. */
  private step(by: number): void {
    const all = [...this.root.querySelectorAll<HTMLElement>('button, input')];
    const i = all.indexOf(document.activeElement as HTMLElement);
    all[(i + by + all.length) % all.length]?.focus();
  }

  /** Lets a gamepad drive the menus. Call every frame. */
  poll(): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    if (!pad) return;
    const y = (pad.buttons[13]?.pressed ? 1 : 0) - (pad.buttons[12]?.pressed ? 1 : 0) || (Math.abs(pad.axes[1]!) > 0.6 ? Math.sign(pad.axes[1]!) : 0);
    const now = (y > 0 ? 1 : y < 0 ? 2 : 0) + (pad.buttons[0]?.pressed ? 4 : 0) + (pad.buttons[1]?.pressed ? 8 : 0);
    // Buttons are followed in flight too, so one that is already down when a menu opens does not press anything in it.
    const fresh = now & ~this.padWas;
    this.padWas = now;
    if (!this.isOpen) return;
    if (fresh & 1) this.step(1);
    if (fresh & 2) this.step(-1);
    if (fresh & 12) this.actions.device(true);
    if (fresh & 4) (document.activeElement as HTMLElement | null)?.click();
    if (fresh & 8) this.root.querySelector<HTMLElement>('[data-act="back"],[data-act="resume"]')?.click();
  }

  loading(): void {
    this.open('loading', '<p>Picking the lock</p>');
  }

  title(run: Run | null): void {
    const best = bestScores()[0];
    const going = run && (run.sector > 0 || run.goal > 0) ? SECTORS[run.sector % SECTORS.length]! : null;
    const far = reached();
    this.open('front', `
      <h1>Magpie</h1>
      <p class="pitch">You stole the finest ship ever built. Seven sectors stand between you and open sky.</p>
      ${rhyme(far, far > 0)}
      <nav>${going ? button('carryOn', `Continue at ${going.number.toLowerCase()} ${going.line}`, true) + button('fly', 'New run') : button('fly', 'Fly', true)}${button('controls', 'Controls')}${button('settings', 'Settings')}</nav>
      ${best ? `<p class="best">Best ${commas(best.points)}</p>` : ''}`);
    this.home = () => this.title(run);
  }
  private home: () => void = () => {};

  pause(goal: string): void {
    this.open('pause', `<h1>Paused</h1>${goal ? `<p>${goal}</p>` : ''}<nav>${button('resume', 'Fly on', true)}${button('again', 'Try this part again')}${button('controls', 'Controls')}${button('settings', 'Settings')}${button('leave', 'Leave')}</nav>`);
    this.home = () => this.pause(goal);
  }

  /** The browser is still holding the mouse back after Esc. Nothing else can be picked while we wait for it. */
  hold(waiting: boolean): void {
    const [screen, main] = [this.root.querySelector<HTMLElement>('.screen'), this.root.querySelector<HTMLElement>('.main')];
    if (!screen || !main) return;
    screen.inert = waiting;
    main.textContent = waiting ? 'One moment' : 'Click to fly on';
    if (!waiting) main.focus({ preventScroll: true });
  }

  won(run: Run): void {
    const table = bestScores().map((s) => `<li class="${s.id === run.id ? 'you' : ''}">${commas(s.points)}</li>`).join('');
    this.open('won', `<h1>Open sky</h1>${rhyme(SECTORS.length, false)}<div class="score"><p>Final score</p><b>${commas(run.score)}</b><ol>${table}</ol></div><nav>${button('carryOn', 'Fly on, harder', true)}${button('leave', 'Leave')}</nav>`);
  }

  private controls(): void {
    this.open('controls', `<h1>Controls</h1><table><thead><tr><td></td><th>Mouse and keys</th><th>Gamepad</th></tr></thead>${CONTROLS.map(([w, m, p]) => `<tr><th>${w}</th><td>${m}</td><td>${p}</td></tr>`).join('')}</table><nav>${button('back', 'Back', true)}</nav>`, () => this.home());
  }

  private settings(): void {
    const slide = (key: 'sensitivity' | 'fov' | 'music' | 'effects' | 'motion', label: string, min: number, max: number, step = 0.05): string => `<label><span>${label}</span><input type="range" name="${key}" min="${min}" max="${max}" step="${step}" value="${settings[key]}"></label>`;
    const tick = (key: 'invertY' | 'flashes', label: string): string => `<label><span>${label}</span><input type="checkbox" name="${key}"${settings[key] ? ' checked' : ''}></label>`;
    const pick = (key: 'difficulty' | 'quality', label: string, options: string[]): string =>
      `<fieldset><legend>${label}</legend>${options.map((o) => `<label><input type="radio" name="${key}" value="${o}"${settings[key] === o ? ' checked' : ''}><span>${o[0]!.toUpperCase() + o.slice(1)}</span></label>`).join('')}</fieldset>`;
    this.open('settings', `<h1>Settings</h1><form>
      ${pick('difficulty', 'Difficulty', ['easy', 'normal', 'hard'])}
      ${slide('sensitivity', 'Look speed', 0.2, 3)}${tick('invertY', 'Invert vertical look')}
      ${slide('music', 'Music', 0, 1)}${slide('effects', 'Effects', 0, 1)}
      ${pick('quality', 'Picture', ['low', 'medium', 'high'])}${slide('fov', 'Field of view', 60, 90, 1)}
      ${slide('motion', 'Screen motion', 0, 1)}${tick('flashes', 'Bright flashes')}
      </form><nav>${button('back', 'Back', true)}${button('full', 'Full screen')}${button('teach', 'Show hints again')}</nav>`, () => this.home());
  }

  private change(input: HTMLInputElement): void {
    const { name, value, checked } = input;
    if (name === 'invertY' || name === 'flashes') settings[name] = checked;
    else if (name === 'sensitivity' || name === 'fov' || name === 'motion' || name === 'music' || name === 'effects') settings[name] = Number(value);
    else if (name === 'difficulty') settings.difficulty = value as typeof settings.difficulty;
    else if (name === 'quality') settings.quality = value as Quality;
    saveSettings();
    this.actions.changed();
  }
}
