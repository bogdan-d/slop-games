import { lessons, saveLessons } from '../core/settings.ts';
import type { Name } from '../play/types.ts';
import type { World } from '../play/world.ts';
import type { Hud } from './hud.ts';

interface Lesson {
  id: string;
  text: string;
  /** The same for a gamepad. */
  pad?: string;
  /** Worth saying now. `t` is seconds since the run began. */
  when(w: World, t: number): boolean;
  /** The player has just done it, asked or not. */
  done?(w: World): boolean;
  /** Which slot of the tool row this brings in. */
  tool?: 'swarm' | 'wing' | 'talon' | 'shriek' | 'hole';
  /** Skips the queue. */
  urgent?: boolean;
}

const near = (w: World, within: number, name?: Name): number => {
  let n = 0;
  for (const b of w.bodies) if (b.side === 'them' && b.hp > 0 && (name ? b.kind.name === name : b.kind.speed) && b.at.distanceTo(w.ship.body.at) < within) n++;
  return n;
};
const event = (w: World, type: 'throw' | 'grab'): boolean => w.events.some((e) => e.type === type && e.body.side === 'us');
const cue = (w: World, name: string): boolean => w.events.some((e) => e.type === 'cue' && e.name === name && !e.at);
const fired = (w: World, gun: number): boolean => w.events.some((e) => e.type === 'fire' && e.gun === gun);

/** In order of priority. Each is taught once, at the moment it is useful. */
const LESSONS: Lesson[] = [
  { id: 'shield', text: 'Shield down. Get clear and it refills', when: (w) => w.ship.shield <= 0 && !w.warp, urgent: true },
  { id: 'flare', text: 'Flare coming. Get behind a rock', when: (w) => !!w.flare && w.flare.left > 0, urgent: true },
  { id: 'fly', text: 'Mouse to look. [W] flies where you look', pad: 'Right stick to look. Left stick flies where you look', when: (_, t) => t > 1, done: (w) => w.ship.body.at.length() > 60 },
  { id: 'boost', text: 'Hold [Shift] to boost', pad: 'Hold [A] to boost', tool: 'wing', when: (w) => !!w.marker && w.marker.at.distanceTo(w.ship.body.at) > 120 && near(w, 300) === 0, done: (w) => w.ship.boosting },
  { id: 'fire', text: 'Hold [left mouse] to fire', pad: 'Hold [RT] to fire', when: (w) => near(w, 380) > 0, done: (w) => fired(w, 0) },
  { id: 'grab', text: 'Shots cannot break this lock. [E] grabs a rock', pad: 'Shots cannot break this lock. [RB] grabs a rock', tool: 'talon', when: (w) => w.marker?.kind.name === 'padlock' && w.marker.at.distanceTo(w.ship.body.at) < 170, done: (w) => event(w, 'grab') },
  { id: 'throw', text: 'Aim, then [E] throws it', pad: 'Aim, then [RB] throws it', tool: 'talon', when: (w) => !!w.ship.held, done: (w) => event(w, 'throw') },
  { id: 'dodge', text: 'Tap [Space] to dodge', pad: 'Tap [A] to dodge', tool: 'wing', when: (w) => w.ship.quiet < 0.6 && !w.warp, done: (w) => cue(w, 'kick') && !w.ship.boosting },
  { id: 'swarm', text: 'Hold [right mouse] to slow time, sweep over foes, let go', pad: 'Hold [LT] to slow time, sweep over foes, let go', tool: 'swarm', when: (w) => (near(w, 380, 'shrike') > 0 || near(w, 300) > 4) && w.ship.energy > 60 && w.kills > 6, done: (w) => cue(w, 'launch') },
  { id: 'face', text: '[Tab] turns you to the marker', pad: '[LB] turns you to the marker', when: (w, t) => t > 20 && !!w.marker && !w.warp && w.marker.at.clone().sub(w.ship.body.at).normalize().dot(w.ship.forward) < -0.2 },
  { id: 'warp', text: 'Steer for the gaps. Nothing in here can kill you', when: (w) => !!w.warp },
  { id: 'scatter', text: '[2] for Scatter. Best up close', pad: '[D-pad] changes guns. Scatter is best up close', when: (w) => w.level > 0 && near(w, 190) > 3, done: (w) => fired(w, 1) },
  { id: 'hole', text: 'Black hole ready. [G] throws it', pad: 'Black hole ready. [Y] throws it', tool: 'hole', when: (w) => w.ship.hole >= 1 && near(w, 400) > 1, done: (w) => cue(w, 'hole') },
  { id: 'shriek', text: 'Too close? [F] blasts them back', pad: 'Too close? [B] blasts them back', tool: 'shriek', when: (w) => w.kills > 14 && w.ship.shriek <= 0 && near(w, 120) > 2, done: (w) => cue(w, 'shriek') },
  { id: 'missile', text: 'You can grab missiles too. Throw them back', tool: 'talon', when: (w) => near(w, 200, 'missile') > 0 },
  { id: 'snare', text: 'Mines jump at you. Shoot them, or grab them and throw', when: (w) => near(w, 150, 'snare') > 0 && !w.warp },
  { id: 'line', text: 'A fowler is aiming. When its line stops moving, dodge', when: (w) => w.beams.some((b) => b.look === 'aim') && near(w, 520, 'fowler') > 0 },
  { id: 'rail', text: '[4] for Rail. It reaches any distance', pad: '[D-pad] changes guns. Rail reaches any distance', when: (w) => near(w, 520, 'fowler') > 0, done: (w) => fired(w, 3) },
  { id: 'arc', text: '[3] for Arc. It jumps between foes', pad: '[D-pad] changes guns. Arc jumps between foes', when: (w) => w.level > 1 && near(w, 220) > 3, done: (w) => fired(w, 2) },
  { id: 'warden', text: 'That cage shields the others. Break it first', when: (w) => near(w, 400, 'warden') > 0 },
];

/** Teaches the controls in play instead of in a manual, one line at a time. */
export class Coach {
  private readonly known = new Set(lessons());
  private current: Lesson | null = null;
  /** Seconds until the next line may appear. */
  private rest = 0;
  private seconds = 0;

  update(w: World, hud: Hud, dt: number, pad: boolean): void {
    this.seconds += dt;
    this.rest -= dt;
    for (const l of LESSONS) {
      if (this.known.has(l.id) || !l.done?.(w)) continue;
      this.learn(l);
      if (this.current !== l) continue;
      this.current = null;
      this.rest = 1.2;
      hud.clearHint();
    }
    const next = LESSONS.find((l) => !this.known.has(l.id) && l !== this.current && (this.rest <= 0 || (l.urgent && !this.current?.urgent)) && l.when(w, this.seconds));
    if (next) {
      if (this.current) this.learn(this.current);
      this.current = next;
      this.rest = 7;
      hud.hint(pad ? (next.pad ?? next.text) : next.text, 6.5);
    } else if (this.current && this.rest <= 0) {
      this.learn(this.current);
      this.current = null;
    }
    hud.reveal(new Set(LESSONS.filter((l) => l.tool && (l === this.current || this.known.has(l.id))).map((l) => l.tool!)));
  }

  private learn(l: Lesson): void {
    this.known.add(l.id);
    saveLessons([...this.known]);
  }
}
