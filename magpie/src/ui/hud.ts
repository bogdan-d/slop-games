import * as THREE from 'three';
import { clamp } from '../core/math.ts';
import type { Stage } from '../core/stage.ts';
import { BOSSES } from '../play/bosses.ts';
import { WEAPONS } from '../play/ship.ts';
import type { Body, Boon, Event } from '../play/types.ts';
import type { World } from '../play/world.ts';

const BONE = '#eef3f7';
const EMBER = '#ff5a3c';
const GOLD = '#ffc531';
const TEAL = '#2be3c4';
const VIOLET = '#a873ff';
/** A round-tipped flight feather and its quill, pointing up from the root. */
const FEATHER = '<path d="M0-8C-6-20-11-38-9.5-55-8.4-66 7-68 9.5-56 11.5-40 6-20 0-8Z"/><path class="quill" d="M0-12C.6-28 .4-44 0-60"/>';

const GLYPHS: Record<string, string> = {
  Pulse: 'M8 20V6M16 20V6M8 3v0M16 3v0',
  Scatter: 'M12 20 4 6M12 20 8 4M12 20V3M12 20 16 4M12 20 20 6',
  Arc: 'M13 2 7 12h5l-2 10 8-13h-5z',
  Rail: 'M7 21V3M17 21V3M12 17V7',
  Swarm: 'M5 10l7-6 7 6M5 15l7-6 7 6M5 20l7-6 7 6',
  Wing: 'M3 6c9 0 15 4 18 13-6-3-9-3-13-2 1-2 0-3-3-4 1-3 0-5-2-7z',
  Talon: 'M6 3c0 8 1 13 6 18M12 3c0 7 0 12 0 18M18 3c0 8-1 13-6 18',
  Shriek: 'M4 12h2M9 8v8M13 5v14M17 8v8M21 11v2',
  Singularity: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM2 15c4 2 16-2 20-6',
};
const glyph = (name: string): string => `<svg viewBox="0 0 24 24"><path d="${GLYPHS[name]}"/></svg>`;

const commas = (n: number): string => Math.round(n).toLocaleString('en-US');

interface Popup {
  at: THREE.Vector3;
  text: string;
  age: number;
  strong: boolean;
}

/** Everything written or drawn over the view while flying. */
export class Hud {
  readonly root: HTMLElement;
  private readonly stage: Stage;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly el: Record<'score' | 'times' | 'goal' | 'left' | 'boss' | 'bossName' | 'bossBar' | 'fan' | 'shield' | 'gun' | 'boons' | 'hint' | 'title' | 'line' | 'calls' | 'alert' | 'fall' | 'advice', HTMLElement>;
  private readonly guns: HTMLElement[];
  private readonly tools: Record<'swarm' | 'wing' | 'talon' | 'shriek' | 'hole', HTMLElement>;
  private readonly popups: Popup[] = [];
  private readonly wounds: { from: THREE.Vector3; age: number }[] = [];
  private W = 1920;
  private H = 1080;
  private hit = 0;
  private struck = 0;
  private shownScore = 0;
  private feathers = 0;
  private hintLeft = 0;
  private readonly cache = new Map<HTMLElement, string>();
  private readonly v = new THREE.Vector3();
  private readonly o = new THREE.Vector3();

  constructor(parent: HTMLElement, stage: Stage) {
    this.stage = stage;
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <canvas></canvas>
      <div class="tally"><span data-is="score">0</span><b data-is="times">x1</b><div class="boons" data-is="boons"></div></div>
      <div class="goal"><span data-is="goal"></span> <b data-is="left"></b>
        <div class="boss" data-is="boss" hidden><span data-is="bossName"></span><i><i data-is="bossBar"></i></i></div>
        <div class="alert" data-is="alert"></div>
      </div>
      <svg class="hull" viewBox="-92 -92 184 104" role="img" aria-label="Hull and shield">
        <defs><linearGradient id="vane" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="-68"><stop stop-color="#9a5cff"/><stop offset=".34" stop-color="#3a7bff"/><stop offset=".62" stop-color="#2be3c4"/><stop offset=".7" stop-color="#eef3f7"/></linearGradient></defs>
        <path class="track" pathLength="100" d="M-78-20A80 80 0 0 1 78-20"/><path class="shield" data-is="shield" pathLength="100" d="M-78-20A80 80 0 0 1 78-20"/>
        <g data-is="fan"></g>
      </svg>
      <div class="arms">
        <div class="tools">
          ${tool('swarm', 'Swarm', 'Right', 'LT')}${tool('wing', 'Wing', 'Shift', 'A')}${tool('talon', 'Talon', 'E', 'RB')}${tool('shriek', 'Shriek', 'F', 'B')}${tool('hole', 'Singularity', 'G', 'Y')}
        </div>
        <div class="guns"><span data-is="gun"></span>${WEAPONS.map((w, i) => `<div class="gun">${glyph(w.name)}<kbd>${i + 1}</kbd></div>`).join('')}</div>
      </div>
      <div class="calls" data-is="calls" aria-live="polite"></div>
      <p class="hint" data-is="hint" role="status"></p>
      <div class="title"><h2 data-is="title"></h2><p data-is="line"></p></div>
      <div class="fall" data-is="fall" hidden><h2>Caught</h2><p data-is="advice"></p><p class="keys">Click to try again</p><p class="pad">Press A to try again</p></div>`;
    parent.append(this.root);
    const find = (name: string): HTMLElement => this.root.querySelector<HTMLElement>(`[data-is="${name}"]`)!;
    this.el = Object.fromEntries(['score', 'times', 'goal', 'left', 'boss', 'bossName', 'bossBar', 'fan', 'shield', 'gun', 'boons', 'hint', 'title', 'line', 'calls', 'alert', 'fall', 'advice'].map((n) => [n, find(n)])) as Hud['el'];
    this.tools = Object.fromEntries(['swarm', 'wing', 'talon', 'shriek', 'hole'].map((n) => [n, this.root.querySelector(`[data-tool="${n}"]`)])) as Hud['tools'];
    this.guns = [...this.root.querySelectorAll<HTMLElement>('.gun')];
    this.canvas = this.root.querySelector('canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
  }

  show(visible: boolean): void {
    this.root.classList.toggle('on', visible);
  }

  private pad = false;
  /** Labels follow whatever the player last touched. */
  device(pad: boolean): void {
    if (pad === this.pad) return;
    this.pad = pad;
    this.root.classList.toggle('on-pad', pad);
  }

  /** Big words for a big moment. */
  announce(title: string, line = ''): void {
    this.el.title.textContent = title;
    this.el.line.textContent = line;
    restart(this.el.title.parentElement!, 'go');
  }

  /** One instruction. Text between brackets becomes a key cap: "[E] grabs a rock". */
  hint(text: string, seconds = 7): void {
    this.el.hint.innerHTML = text.replace(/\[(.+?)\]/g, '<kbd>$1</kbd>');
    this.hintLeft = seconds;
    this.el.hint.classList.add('on');
  }

  /** What got you. An empty line puts it away. */
  fall(advice: string): void {
    this.el.fall.hidden = !advice;
    this.el.advice.textContent = advice;
    if (!advice) return;
    this.clearHint();
    this.el.title.parentElement!.classList.remove('go');
  }

  clearHint(): void {
    this.hintLeft = 0;
    this.el.hint.classList.remove('on');
  }

  call(text: string, extra = ''): void {
    const p = document.createElement('p');
    p.innerHTML = `<b></b> <span></span>`;
    p.firstElementChild!.textContent = text;
    p.lastElementChild!.textContent = extra;
    this.el.calls.prepend(p);
    while (this.el.calls.children.length > 3) this.el.calls.lastElementChild!.remove();
    p.addEventListener('animationend', () => p.remove());
  }

  /** Writes only when something changed: the browser never re-lays out a still HUD. */
  private set(el: HTMLElement, text: string): void {
    if (this.cache.get(el) === text) return;
    this.cache.set(el, text);
    el.textContent = text;
  }

  /** Tools join the row as they are taught, so nobody faces all of them at once. */
  reveal(tools: ReadonlySet<string>): void {
    for (const [name, el] of Object.entries(this.tools)) el.hidden = !tools.has(name);
  }

  listen(events: readonly Event[]): void {
    for (const e of events) {
      if (e.type === 'hit' && e.body.side === 'them') this.hit = 1;
      else if (e.type === 'die' && e.points > 0) {
        this.struck = 1;
        this.popups.push({ at: e.body.at.clone(), text: `+${commas(e.points)}`, age: 0, strong: !!e.style || e.points >= 1000 });
        if (e.style) this.call(e.style, `+${commas(e.points)}`);
      } else if (e.type === 'say') this.call(e.text, e.style);
      else if (e.type === 'boon') this.call(e.boon.name, e.boon.text);
      else if (e.type === 'hurt' && e.amount > 3) this.wounds.push({ from: e.from.clone(), age: 0 });
      else if (e.type === 'take' && e.body.kind.name === 'repair') this.call('Repaired', 'One feather back');
      else if (e.type === 'take' && e.body.kind.name === 'cell') this.call('Recharged', 'Shield, energy and boost are full');
      else if (e.type === 'take' && e.body.kind.name === 'wingman') this.call('Fledgling', 'A wingman for half a minute');
      else if (e.type === 'take' && e.body.kind.name === 'relic') this.call('Stolen', '+1,000');
    }
  }

  update(w: World, real: number): void {
    const { ship } = w;
    this.shownScore += (w.score - this.shownScore) * (1 - Math.exp(-real * 9));
    if (w.score - this.shownScore < 1) this.shownScore = w.score;
    this.set(this.el.score, commas(this.shownScore));
    const times = `x${Math.floor(w.times)}`;
    if (this.cache.get(this.el.times) !== times) restart(this.el.times, 'bump');
    this.set(this.el.times, times);
    this.el.times.style.setProperty('--next', String(w.times % 1));

    this.goal(w);
    this.hull(ship.feathers, ship.stats.feathers, ship.shield);

    this.set(this.el.gun, ship.spent ? 'Pulse, recharging' : WEAPONS[ship.weapon]!.name);
    this.guns.forEach((g, i) => g.classList.toggle('on', i === ship.weapon));
    const ready = (el: HTMLElement, amount: number, armed = amount >= 1): void => {
      el.style.setProperty('--full', amount.toFixed(2));
      el.classList.toggle('ready', armed);
    };
    ready(this.tools.swarm, clamp(ship.energy / 12, 0, 1));
    ready(this.tools.wing, clamp(ship.wing / 26, 0, 1));
    ready(this.tools.talon, ship.held || ship.grabbable ? 1 : 0.35, !!(ship.held || ship.grabbable));
    ready(this.tools.shriek, 1 - ship.shriek / ship.stats.shriekEvery);
    ready(this.tools.hole, ship.hole);

    const running = ship.boons.filter((b) => b.boon.seconds < Infinity);
    const key = running.map((b) => b.boon.id).join();
    if (this.cache.get(this.el.boons) !== key) {
      this.cache.set(this.el.boons, key);
      this.el.boons.innerHTML = running.map((b) => `<div>${b.boon.name}<i></i></div>`).join('');
    }
    running.forEach((b, i) => (this.el.boons.children[i] as HTMLElement).style.setProperty('--full', (b.left / b.boon.seconds).toFixed(3)));

    const { flare } = w;
    this.set(this.el.alert, !flare ? '' : flare.left > 0 ? `Flare in ${Math.ceil(flare.left)}. ${flare.covered ? 'This rock covers you' : 'Put a rock between you and the sun'}` : flare.covered ? 'Covered' : 'Burning');
    this.el.alert.classList.toggle('safe', !!flare?.covered);

    if (this.hintLeft > 0 && (this.hintLeft -= real) <= 0) this.clearHint();
    this.draw(w, real);
  }

  private goal(w: World): void {
    const boss = w.marks.filter((b) => b.hp > 0 && BOSSES[b.kind.name]);
    const fighting = !!w.goal && boss.length > 0;
    this.set(this.el.goal, w.goal?.text ?? '');
    const left = w.marksLeft();
    this.set(this.el.left, w.goal && !fighting && w.marks.length > 1 && !w.marks.some((b) => b.kind.name === 'gate') ? `${left} left` : '');
    this.el.boss.hidden = !fighting;
    if (!fighting) return;
    const all = w.marks.reduce((s, b) => s + b.maxHp, 0);
    this.el.bossBar.style.transform = `scaleX(${clamp(w.marks.reduce((s, b) => s + Math.max(0, b.hp), 0) / all, 0, 1).toFixed(3)})`;
    this.set(this.el.bossName, BOSSES[boss[0]!.kind.name]!);
  }

  private hull(feathers: number, most: number, shield: number): void {
    const { fan } = this.el;
    if (fan.childElementCount !== most) {
      const spread = Math.min(132, 21 * most);
      fan.innerHTML = Array.from({ length: most }, (_, i) => `<g transform="rotate(${-spread / 2 + (spread * i) / (most - 1)})">${FEATHER}</g>`).join('');
      this.feathers = -1;
    }
    if (feathers !== this.feathers) {
      this.feathers = feathers;
      [...fan.children].forEach((f, i) => f.classList.toggle('lost', i >= feathers));
      fan.classList.toggle('last', feathers === 1);
    }
    this.el.shield.style.strokeDasharray = `${shield.toFixed(1)} 200`;
    this.el.shield.classList.toggle('low', shield < 30);
  }

  // Everything below is drawn, because it moves with the view.

  private draw(w: World, real: number): void {
    const { ctx, canvas } = this;
    const dpr = Math.min(devicePixelRatio, 2);
    const size = [Math.round(innerWidth * dpr), Math.round(innerHeight * dpr)] as const;
    if (canvas.width !== size[0] || canvas.height !== size[1]) [canvas.width, canvas.height] = size;
    // Everything is drawn in the units of a 1080p screen and scaled to fit this one.
    const zoom = clamp(Math.min(innerWidth / 1920, innerHeight / 1080), 0.75, 2.2);
    const [W, H] = ([this.W, this.H] = [innerWidth / zoom, innerHeight / zoom]);
    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = 'round';
    ctx.font = '500 14px "Saira Variable", sans-serif';
    ctx.textAlign = 'center';
    const eye = this.stage.camera.position;
    const focal = H / 2 / Math.tan((this.stage.camera.fov * Math.PI) / 360);

    for (const b of w.bodies) {
      if (b.hp <= 0 || b.side !== 'them' || !b.kind.score) continue;
      const d = b.at.distanceTo(eye);
      const front = this.stage.project(b.at, this.v);
      const [x, y] = [this.v.x * W, (1 - this.v.y) * H];
      const inside = front && x > 0 && x < W && y > 0 && y < H;
      if (inside) {
        if (!BOSSES[b.kind.name]) this.bracket(b, x, y, clamp((b.radius / d) * focal * 1.25, 9, H * 0.4), d);
      } else if (b.turn > 0 || b.kind.name === 'missile') this.arrow(b.at, EMBER, 13);
    }
    this.markGoal(w, W, H, focal, eye);
    this.markTalon(w.ship.held ?? w.ship.grabbable, !!w.ship.held, W, H, focal, eye);
    this.markLocks(w.ship.locks, W, H, w.time);

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i]!;
      if ((p.age += real) > 1) {
        this.popups.splice(i, 1);
        continue;
      }
      if (!this.stage.project(p.at, this.v)) continue;
      ctx.globalAlpha = 1 - p.age ** 3;
      ctx.fillStyle = p.strong ? GOLD : BONE;
      ctx.font = `600 ${p.strong ? 22 : 15}px "Saira Variable", sans-serif`;
      ctx.fillText(p.text, this.v.x * W, (1 - this.v.y) * H - 14 - p.age * 34);
      ctx.globalAlpha = 1;
    }
    this.crosshair(w, W / 2, H / 2, focal, real);
  }

  private bracket(b: Body, x: number, y: number, r: number, d: number): void {
    const { ctx } = this;
    const attacking = b.turn > 0;
    ctx.globalAlpha = attacking ? 1 : clamp(1.15 - d / 620, 0.28, 0.75);
    ctx.strokeStyle = b.warded ? GOLD : EMBER;
    ctx.lineWidth = attacking ? 2.4 : 1.4;
    const c = Math.min(r * 0.45, 12);
    ctx.beginPath();
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
      ctx.moveTo(x + sx * r, y + sy * (r - c));
      ctx.lineTo(x + sx * r, y + sy * r);
      ctx.lineTo(x + sx * (r - c), y + sy * r);
    }
    ctx.stroke();
    if (b.hp < b.maxHp && b.maxHp > 20) {
      const wide = Math.max(26, r * 1.6);
      ctx.fillStyle = 'rgba(5,6,9,.6)';
      ctx.fillRect(x - wide / 2, y - r - 9, wide, 3);
      ctx.fillStyle = b.warded ? GOLD : EMBER;
      ctx.fillRect(x - wide / 2, y - r - 9, (wide * b.hp) / b.maxHp, 3);
    }
    ctx.globalAlpha = 1;
  }

  /** A pointer on a circle round the crosshair, towards something out of view. */
  private arrow(at: THREE.Vector3, color: string, size: number, label = ''): void {
    const { ctx } = this;
    const { camera } = this.stage;
    const to = this.o.copy(at).applyMatrix4(camera.matrixWorldInverse);
    const a = Math.atan2(-to.y, to.x);
    const R = Math.min(this.W, this.H) * 0.36;
    const [x, y] = [this.W / 2 + Math.cos(a) * R, this.H / 2 + Math.sin(a) * R];
    ctx.save();
    ctx.translate(x, y);
    if (label) {
      ctx.fillStyle = color;
      ctx.fillText(label, -Math.cos(a) * 24, -Math.sin(a) * 24 + 4);
    }
    ctx.rotate(a);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.5, -size * 0.75);
    ctx.lineTo(-size * 0.15, 0);
    ctx.lineTo(-size * 0.5, size * 0.75);
    ctx.fill();
    ctx.restore();
  }

  /** One marker, always on screen. Hollow gold: go and take it. Solid ember: destroy it. */
  private markGoal(w: World, W: number, H: number, focal: number, eye: THREE.Vector3): void {
    if (w.warp) return;
    const { ctx } = this;
    const gates = w.marks.some((b) => b.hp > 0 && b.kind.name === 'gate');
    // At the gates the choice is the point, so each shows what it holds.
    for (const b of gates ? w.marks : w.marker ? [w.marker] : []) {
      const d = b.at.distanceTo(eye);
      const front = this.stage.project(b.at, this.v);
      const [x, y] = [this.v.x * W, (1 - this.v.y) * H];
      const hostile = b.side === 'them';
      const color = hostile ? EMBER : GOLD;
      if (!front || x < W * 0.06 || x > W * 0.94 || y < H * 0.06 || y > H * 0.94) {
        if (!gates || b === w.marker) this.arrow(b.at, color, 17, `${Math.round(d)} m`);
        continue;
      }
      const r = clamp((b.radius / d) * focal, 0, H * 0.3);
      const boon = w.offers.get(b.id);
      if (boon) {
        // Clear of the feathers, and never down on the dash.
        this.sign(boon, x, Math.min(y + r * 1.25 + 30, H * 0.72));
        continue;
      }
      const top = y - r - 24;
      ctx.fillStyle = ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, top - 8);
      ctx.lineTo(x + 7, top);
      ctx.lineTo(x, top + 8);
      ctx.lineTo(x - 7, top);
      ctx.closePath();
      hostile ? ctx.fill() : ctx.stroke();
      if (d > 60) ctx.fillText(`${Math.round(d)} m`, x, top - 14);
    }
  }

  /** What a gate holds: its name, and what it does. */
  private sign({ name, text }: Boon, x: number, y: number): void {
    const { ctx } = this;
    const before = ctx.font;
    ctx.font = '500 20px "Saira Variable", sans-serif';
    const wide = ctx.measureText(text).width + 28;
    ctx.fillStyle = '#050609b0';
    ctx.fillRect(x - wide / 2, y - 28, wide, 68);
    ctx.fillStyle = BONE;
    ctx.fillText(text, x, y + 27);
    ctx.fillStyle = GOLD;
    ctx.font = '600 27px "Saira Variable", sans-serif';
    ctx.fillText(name, x, y);
    ctx.font = before;
  }

  private markTalon(b: Body | null, held: boolean, W: number, H: number, focal: number, eye: THREE.Vector3): void {
    if (!b || held || !this.stage.project(b.at, this.v)) return;
    const { ctx } = this;
    const [x, y] = [this.v.x * W, (1 - this.v.y) * H];
    const r = clamp((b.radius / b.at.distanceTo(eye)) * focal * 1.2, 10, 120);
    ctx.strokeStyle = VIOLET;
    ctx.lineWidth = 2;
    for (const a of [0.5, 2.6, 4.7]) {
      ctx.beginPath();
      ctx.arc(x, y, r, a - 0.42, a + 0.42);
      ctx.stroke();
    }
    ctx.fillStyle = VIOLET;
    ctx.fillText(this.pad ? 'RB' : 'E', x, y + r + 16);
  }

  private markLocks(locks: readonly Body[], W: number, H: number, time: number): void {
    const { ctx } = this;
    const count = new Map<Body, number>();
    for (const b of locks) count.set(b, (count.get(b) ?? 0) + 1);
    for (const [b, n] of count) {
      if (!this.stage.project(b.at, this.v)) continue;
      ctx.save();
      ctx.translate(this.v.x * W, (1 - this.v.y) * H);
      ctx.fillStyle = ctx.strokeStyle = TEAL;
      ctx.lineWidth = 2.5;
      if (n > 1) ctx.fillText(String(n), 26, 4);
      ctx.rotate(Math.PI / 4 + time * 2.4);
      ctx.strokeRect(-12, -12, 24, 24);
      ctx.restore();
    }
  }

  private crosshair(w: World, x: number, y: number, focal: number, real: number): void {
    const { ctx } = this;
    const { ship } = w;
    this.hit = Math.max(0, this.hit - real * 9);
    this.struck = Math.max(0, this.struck - real * 4);
    const line = (x1: number, y1: number, x2: number, y2: number): void => {
      ctx.moveTo(x + x1, y + y1);
      ctx.lineTo(x + x2, y + y2);
    };
    const arc = (r: number, from: number, to: number): void => {
      ctx.moveTo(x + Math.cos(from) * r, y + Math.sin(from) * r);
      ctx.arc(x, y, r, from, to);
    };
    ctx.shadowColor = 'rgba(0,0,0,.65)';
    ctx.shadowBlur = 3;
    ctx.strokeStyle = BONE;
    ctx.fillStyle = BONE;
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (ship.slow) {
      const r = Math.tan(0.16) * focal;
      ctx.setLineDash([3, 9]);
      arc(r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillText(`${ship.locks.length} of ${ship.stats.locks}`, x, y + r + 20);
      ctx.beginPath();
    } else if (ship.weapon === 0) for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) line(a * 8, b * 8, a * 15, b * 15);
    else if (ship.weapon === 1) for (let i = 0; i < 6; i++) arc(Math.tan(0.075) * focal * 0.8, (i / 6) * 6.283 + 0.2, (i / 6) * 6.283 + 0.75);
    else if (ship.weapon === 2) (arc(20, -0.9, 0.9), arc(20, Math.PI - 0.9, Math.PI + 0.9));
    else (line(-26, 0, -9, 0), line(9, 0, 26, 0), line(0, -9, 0, -5), line(0, 9, 0, 5));
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 1.7, 0, 7);
    ctx.fill();
    if (ship.weapon === 3 && ship.rail < 1) {
      ctx.strokeStyle = VIOLET;
      ctx.beginPath();
      arc(31, -Math.PI / 2, -Math.PI / 2 + ship.rail * Math.PI * 2);
      ctx.stroke();
    }

    if (this.hit > 0 || this.struck > 0) {
      const [k, r] = this.struck > 0 ? [this.struck, 19 - this.struck * 5] : [this.hit, 12];
      ctx.globalAlpha = Math.min(1, k * 1.5);
      ctx.strokeStyle = this.struck > 0 ? GOLD : '#fff';
      ctx.lineWidth = this.struck > 0 ? 3 : 2;
      ctx.beginPath();
      for (const [a, b] of [[1, 1], [-1, 1], [1, -1], [-1, -1]] as const) line(a * r, b * r, a * (r + 7), b * (r + 7));
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Gauges sit where the eyes already are, and leave when there is nothing to say.
    const gauge = (value: number, color: string, right: boolean): void => {
      if (value > 0.985) return;
      const r = 58;
      const [from, to] = right ? [0.75, -0.75] : [Math.PI - 0.75, Math.PI + 0.75];
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(238,243,247,.16)';
      ctx.beginPath();
      ctx.arc(x, y, r, from, to, right);
      ctx.stroke();
      ctx.strokeStyle = value < 0.15 ? EMBER : color;
      ctx.beginPath();
      ctx.arc(x, y, r, from, from + (to - from) * clamp(value, 0.01, 1), right);
      ctx.stroke();
    };
    gauge(ship.energy / 100, VIOLET, true);
    gauge(ship.wing / 100, TEAL, false);

    ctx.shadowBlur = 0;
    for (let i = this.wounds.length - 1; i >= 0; i--) {
      const wound = this.wounds[i]!;
      if ((wound.age += real) > 1.2) {
        this.wounds.splice(i, 1);
        continue;
      }
      const to = this.o.copy(wound.from).applyMatrix4(this.stage.camera.matrixWorldInverse);
      const a = Math.atan2(-to.y, to.x);
      ctx.globalAlpha = 1 - wound.age / 1.2;
      ctx.strokeStyle = EMBER;
      ctx.lineWidth = 9;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.arc(x, y, 150, a - 0.3, a + 0.3);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
}

const tool = (id: string, name: string, key: string, button: string): string => `<div class="tool" data-tool="${id}" title="${name}"><i>${glyph(name)}</i><kbd class="keys">${key}</kbd><kbd class="pad">${button}</kbd></div>`;
const restart = (el: HTMLElement, name: string): void => {
  el.classList.remove(name);
  void el.offsetWidth;
  el.classList.add(name);
};
