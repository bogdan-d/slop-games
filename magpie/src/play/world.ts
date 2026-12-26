import { Quaternion, Vector3 } from 'three';
import type { Tunnel } from '../art/tunnel.ts';
import { closest, onSphere, rand, sweep } from '../core/math.ts';
import type { Difficulty } from '../core/settings.ts';
import { solid as gateSolid, type Gate, TUNNEL } from './gates.ts';
import { Ship } from './ship.ts';
import { dropFor, rockPieces } from './things.ts';
import type { Beam, Blame, Blast, Body, Boon, Cause, Event, Goal, Kind, LiveBlast, Shot, Side } from './types.ts';

/** Radius of a sector. */
export const SECTOR = 700;

/** How hard the Keepers press. `turns` is how many may shoot at once, `dives` how many may ram. */
const PRESSURE: Record<Difficulty, { turns: number; dives: number; harm: number; pace: number; tough: number }> = {
  easy: { turns: 2, dives: 2, harm: 0.6, pace: 1.35, tough: 0.75 },
  normal: { turns: 3, dives: 4, harm: 1, pace: 1, tough: 1 },
  hard: { turns: 6, dives: 8, harm: 2, pace: 0.6, tough: 1.1 },
};
/** Attacks never start closer together than this, so each can be read. */
const BEAT = 0.4;

/** What crossing a burning beam costs. */
const FENCE = 32;

/** Kills by these pay triple and are called out. */
const STYLE: Partial<Record<Cause, string>> = {
  toss: 'Tossed',
  chain: 'Chain reaction',
  hole: 'Swallowed',
  ram: 'Rammed',
  mirror: 'Returned to sender',
};
/** A Warden's shield stops guns, not these. */
const BREAKS_WARD = new Set<Cause>(['toss', 'chain', 'shriek', 'hole', 'crash']);

export interface Controls {
  /** Radians to turn: x right, y up. */
  look: { x: number; y: number };
  /** x right, y forward, -1 to 1. */
  move: { x: number; y: number };
  isHeld(action: 'fire' | 'swarm' | 'boost'): boolean;
  pressed(action: 'swarm' | 'talon' | 'shriek' | 'singularity' | 'face' | 'boost' | 'weapon1' | 'weapon2' | 'weapon3' | 'weapon4' | 'next' | 'previous'): boolean;
}

/** The tube of a warp run, and what stands in it. */
export interface Warp {
  tunnel: Tunnel;
  gates: (Gate & { hp: number; passed: boolean })[];
  speed: number;
  /** Distance the ship has come. */
  s: number;
}

/** A foe hanging in the Talon is as good as gone. Treasure still counts until it is really aboard. */
const standing = (b: Body): boolean => b.hp > 0 && (b.side !== 'us' || !!b.kind.take);

let nextId = 1;
const [v, n, p, q, hitAt] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];

/** The whole game state and its physical laws. No rendering, no sound: it only reports events. */
export class World {
  readonly ship: Ship;
  readonly bodies: Body[] = [];
  readonly shots: Shot[] = [];
  readonly beams: Beam[] = [];
  readonly blasts: LiveBlast[] = [];
  /** What happened during the last step. */
  readonly events: Event[] = [];
  readonly pressure: (typeof PRESSURE)[Difficulty];

  /** World seconds. Slow motion slows it. */
  time = 0;
  score = 0;
  /** Score multiplier, 1 to 8. */
  times = 1;
  kills = 0;
  /** Earned kills since the last drop. */
  luck = 0;
  /** How many times the rhyme has been completed. Everything gets harder. */
  loop = 0;
  /** Sector, 0 to 6. */
  level = 0;
  warp: Warp | null = null;

  goal: Goal | null = null;
  marks: Body[] = [];
  /** The one thing the player is pointed at. */
  marker: Body | null = null;
  private markerAge = 0;
  /** What each open gate gives, by the gate's id. */
  readonly offers = new Map<number, Boon>();
  /** Direction of the sector's sun. */
  readonly sun = new Vector3(0, 0.3, -1).normalize();
  /** A solar flare on its way (`left` above 0) or burning (below). */
  flare: { left: number; covered: boolean } | null = null;
  /** Dangers that belong to the place itself. */
  weather: ((dt: number) => void) | null = null;
  /** Where the last mark fell, so that what comes out of an egg comes out of the egg. */
  readonly lastFall = new Vector3(0, 30, -280);

  constructor(difficulty: Difficulty) {
    this.pressure = PRESSURE[difficulty];
    this.ship = new Ship(this);
  }

  spawn(kind: Kind, side: Side, at: Vector3, radius = kind.radius): Body {
    const hp = kind.name === 'rock' ? kind.hp * radius * radius : kind.hp * (side === 'them' ? this.pressure.tough * (1 + this.loop * 0.35) : 1);
    const body: Body = {
      id: nextId++, kind, side, at: at.clone(), velocity: new Vector3(), facing: new Quaternion(), radius, hp, maxHp: hp,
      armed: false, stun: 0, turn: 0, warded: false, charge: 0, flash: 0, fuse: 0, burst: kind.burst ?? null, prey: null, think: null,
      spin: 0, axis: onSphere(new Vector3()),
    };
    body.think = kind.mind?.(body, this) ?? null;
    this.bodies.push(body);
    return body;
  }

  private lastTurn = 0;
  /** A foe's request to attack. Only a few may at once, so the player is never drowned. */
  takeTurn(body: Body, seconds: number, dive = false): boolean {
    if (body.side === 'us') return true;
    if (this.time - this.lastTurn < BEAT * this.pressure.pace) return false;
    let busy = 0;
    for (const b of this.bodies) if (b.turn > 0 && b.side === 'them' && (b.kind.name === 'mite') === dive) busy++;
    // Being shot in the back is not a fight. Early on nobody attacks from outside the view, later one may.
    const seen = v.subVectors(body.at, this.ship.body.at).normalize().dot(this.ship.forward) > 0.55;
    const most = (dive ? this.pressure.dives : this.pressure.turns) + this.loop;
    if (busy >= (seen ? most : this.level < 2 ? 0 : 1)) return false;
    body.turn = seconds;
    this.lastTurn = this.time;
    return true;
  }

  /** The nearest thing a body would fight. */
  enemyOf(self: Body): Body | null {
    let [best, near] = [null as Body | null, Infinity];
    const consider = (b: Body): void => {
      const d = b.at.distanceToSquared(self.at);
      if (d < near) [best, near] = [b, d];
    };
    if (self.side === 'them') consider(this.ship.body);
    for (const b of this.bodies) if (b.hp > 0 && b.side !== 'none' && b.side !== self.side && !b.armed && b !== this.ship.held) consider(b);
    return best;
  }

  shoot(by: Body, from: Vector3, dir: Vector3, speed: number, damage: number, radius: number, cause: Cause, life = 900 / speed): void {
    this.shots.push({ side: by.side, cause, at: from.clone(), velocity: dir.clone().normalize().multiplyScalar(speed), radius, damage, life, age: 0, by: by.kind.name });
  }

  beam(side: Side, from: Vector3, to: Vector3, radius: number, damage: number, look: Beam['look'], by: Blame = 'lantern'): void {
    this.beams.push({ side, from: from.clone(), to: to.clone(), radius, damage, look, by });
  }

  explode(blast: Blast, side: Side, at: Vector3, by: Blame): void {
    this.blasts.push({ blast, side, at: at.clone(), left: blast.lasts, by });
    this.events.push({ type: 'blast', at: at.clone(), blast, side, ended: blast.lasts === 0 });
  }

  /** A foe's instant line: hits the ship if it is still on it and nothing is in between. */
  lance(by: Body, end: Vector3, radius: number, damage: number): void {
    const ship = this.ship.body;
    if (by.side !== 'them' || closest(ship.at, by.at, end, p).distanceTo(ship.at) > radius + ship.radius * 0.7) return;
    if (this.sees(by.at, ship.at)) this.hurt(ship, damage, 'foe', by.at, by.kind.name);
  }

  /** The only way anything loses health. */
  hurt(body: Body, amount: number, cause: Cause, from: Vector3 = body.at, by: Blame = 'rock'): void {
    // What is there to be taken cannot be broken, or a stray blast could close the way out.
    if (body.hp <= 0 || amount <= 0 || body.kind.take) return;
    if (body === this.ship.body) return this.ship.hurt(amount * this.pressure.harm, from, by);
    if ((body.warded || body.kind.proof) && !BREAKS_WARD.has(cause)) {
      if (cause !== 'arc') this.events.push({ type: 'ward', at: from.clone() });
      return;
    }
    if (body.maxHp === Infinity) return;
    if (cause === 'scatter' && body.side === 'none') amount *= 3;
    body.hp -= amount;
    // Steady damage glows, a real hit flashes.
    body.flash = Math.max(body.flash, Math.min(1, amount / 6));
    if (body.side !== 'us') this.events.push({ type: 'hit', at: from.clone(), body, cause, amount });
    if (body.hp > 0) return;
    // Volatile things caught in a blast go off a moment later, so a chain reaction can be seen running.
    if (body.burst && cause === 'chain' && body.side === 'none') {
      body.hp = 1;
      body.fuse ||= rand(0.06, 0.24);
    } else this.kill(body, cause);
  }

  kill(body: Body, cause: Cause): void {
    body.hp = 0;
    let [points, style] = [0, null as string | null];
    // A foe that spends itself on us earns nothing.
    if (body.side === 'them' && cause !== 'foe') {
      style = STYLE[cause] ?? null;
      this.kills++;
      this.times = Math.min(8, this.times + 0.25);
      points = Math.round(((body.kind.score ?? 0) * Math.floor(this.times) * (style ? 3 : 1) * this.ship.stats.points) / 10) * 10;
      this.score += points;
      this.ship.reward(body);
      dropFor(this, body);
    }
    if (this.marks.includes(body)) this.lastFall.copy(body.at);
    this.events.push({ type: 'die', body, cause, points, style });
    if (body.burst) this.explode(body.burst, body.side, body.at, body.kind.name === 'rock' ? 'chain' : body.kind.name);
    if (body.kind.name === 'rock' && !body.armed) rockPieces(this, body);
    if (body.kind.leaves && body.side === 'them') this.spawn(body.kind.leaves(), 'none', body.at);
    if (body.kind.hides) this.marks.push(this.spawn(body.kind.hides, 'none', body.at));
  }

  /** Point of `body` nearest to `to`: its centre, or its spine for long things. */
  nearest(body: Body, to: Vector3, out: Vector3): Vector3 {
    return body.kind.spine ? body.kind.spine(body, to, out) : out.copy(body.at);
  }

  step(real: number, controls: Controls): void {
    this.events.length = 0;
    this.beams.length = 0;
    if (this.opening) {
      this.opening = false;
      this.marks = this.goal!.begin(this);
    }
    const dt = real * this.ship.begin(controls);
    this.time += dt;
    // Rail, Arc and Talon act at once, so they must still see the wards of the last step.
    this.ship.step(dt, real, controls);
    this.weather?.(dt);
    for (const b of this.bodies) b.warded = false;
    this.stepBodies(dt);
    this.stepShots(dt);
    this.stepBeams(dt);
    this.stepBlasts(dt);
    for (let i = this.bodies.length - 1; i >= 0; i--) if (this.bodies[i]!.hp <= 0) this.bodies.splice(i, 1);
    this.stepGoal();
    this.point(dt);
  }

  private stepBodies(dt: number): void {
    const ship = this.ship.body;
    // The list grows while we walk it when something spawns; newcomers wait for the next step.
    for (let i = 0, count = this.bodies.length; i < count; i++) {
      const b = this.bodies[i]!;
      if (b.hp <= 0) continue;
      b.turn = Math.max(0, b.turn - dt);
      b.flash = Math.max(0, b.flash - dt * 7);
      if (b === this.ship.held) continue;
      if (b.fuse > 0 && (b.fuse -= dt) <= 0) {
        this.kill(b, 'chain');
        continue;
      }
      if (b.stun > 0) b.stun -= dt;
      else b.think?.(dt);
      if (b.hp <= 0) continue;
      b.at.addScaledVector(b.velocity, dt);
      this.contain(b);

      const reach = b.radius + ship.radius;
      const touch = this.nearest(b, ship.at, p).distanceToSquared(ship.at) < reach * reach;
      if (touch && b.side !== 'us') {
        if (b.kind.take) {
          this.take(b);
          continue;
        }
        if (b.armed) {
          this.kill(b, 'foe');
          continue;
        }
        if (b.kind.solid) this.ship.slide(b, p);
      }
      if (b.armed) this.strike(b, dt);
    }
  }

  take(b: Body): void {
    if (b.hp <= 0) return;
    b.hp = 0;
    b.kind.take!(this, b);
    this.events.push({ type: 'take', body: b });
  }

  /** An armed body goes off on the first solid thing that is not on its side. */
  private strike(b: Body, dt: number): void {
    q.copy(b.at).addScaledVector(b.velocity, -dt);
    for (const other of this.bodies) {
      if (other === b || other.hp <= 0 || !other.kind.solid || other.side === b.side || other === this.ship.held) continue;
      if (sweep(q, b.at, this.nearest(other, b.at, n), other.radius + b.radius) < 0) continue;
      // A big rock crushes what it hits before it breaks, so the first target takes the full weight.
      if (b.kind.name === 'rock' && b.burst) this.hurt(other, b.burst.damage, 'toss', b.at);
      if (b.hp > 0) this.kill(b, b.burst?.cause ?? 'crash');
      return;
    }
  }

  /** Keeps loose things in the sector, or inside the tunnel. */
  private contain(b: Body): void {
    if (this.warp) return;
    const d = b.at.length();
    if (d < SECTOR + 60 || b.at.dot(b.velocity) <= 0) return;
    if (b.armed) this.kill(b, 'crash');
    else b.velocity.reflect(n.copy(b.at).divideScalar(d));
  }

  /** Takes enemy shots out of the air. They are only marked: something may be walking the list right now. */
  quench(at: Vector3, radius: number): void {
    for (const s of this.shots) if (s.side === 'them' && s.at.distanceTo(at) < radius) s.life = 0;
  }

  private stepShots(dt: number): void {
    for (const s of this.shots) if (s.life > 0) this.stepShot(s, dt);
    for (let i = this.shots.length - 1; i >= 0; i--) if (this.shots[i]!.life <= 0) this.shots.splice(i, 1);
  }

  private stepShot(s: Shot, dt: number): void {
    const ship = this.ship.body;
    const from = q.copy(s.at);
    s.at.addScaledVector(s.velocity, dt);
    s.life -= dt;
    s.age += dt;
    const travel = s.velocity.length() * dt;
    let [first, target] = [2, null as Body | null];
    for (const b of this.bodies) {
      if (b.hp <= 0 || b.side === s.side || (b.kind.take && !b.kind.solid)) continue;
      const spot = this.nearest(b, s.at, n);
      const r = b.radius + s.radius;
      const gap = r + travel;
      if (spot.distanceToSquared(s.at) > gap * gap) continue;
      const t = sweep(from, s.at, spot, r);
      if (t >= 0 && t < first) [first, target] = [t, b];
    }
    if (s.side === 'them') {
      const t = sweep(from, s.at, ship.at, ship.radius + s.radius);
      if (t >= 0 && t < first) [first, target] = [t, ship];
    }
    if (target === ship && this.ship.stats.mirror) {
      // Send it back where it came from, faster.
      s.side = 'us';
      s.cause = 'mirror';
      s.velocity.multiplyScalar(-2);
      s.damage *= 3;
      s.life = 3;
      this.events.push({ type: 'mirrored', at: s.at.clone() });
    } else if (this.warp && this.gateStops(from, s)) s.life = 0;
    else if (target) {
      s.life = 0;
      hitAt.lerpVectors(from, s.at, first);
      if (s.cause === 'scatter' && target.maxHp !== Infinity) target.velocity.addScaledVector(s.velocity, (0.03 * 5) / (5 + target.radius));
      this.hurt(target, s.damage, s.cause, target === ship ? from : hitAt, s.by);
    }
  }

  private stepBeams(dt: number): void {
    for (const beam of this.beams) {
      if (beam.damage <= 0) continue;
      const foes = beam.side === 'them';
      const victims = foes ? [this.ship.body, ...this.bodies.filter((b) => b.side === 'us' && b.kind.name !== 'rock')] : this.bodies.filter((b) => b.side === 'them');
      for (const b of victims) {
        const spot = closest(b.at, beam.from, beam.to, p);
        if (spot.distanceTo(b.at) > beam.radius + b.radius * (foes ? 0.6 : 1) || !this.sees(beam.from, b.at, b)) continue;
        if (b !== this.ship.body) this.hurt(b, beam.damage * dt, 'foe', spot);
        else if (this.ship.grace <= 0) {
          // One firm slap, then a moment to get out. Damage by the second would reward rushing through.
          this.hurt(b, FENCE, 'foe', spot, beam.by);
          this.ship.grace = Math.max(this.ship.grace, 0.5);
        }
      }
    }
  }

  /** Whether nothing solid stands between two points. Rocks are cover for everyone. */
  sees(from: Vector3, to: Vector3, except?: Body): boolean {
    for (const b of this.bodies) {
      if (b === except || b.hp <= 0 || b.side !== 'none' || !b.kind.solid || b.radius < 3) continue;
      const spot = this.nearest(b, to, v);
      // The thing the beam starts on does not block it.
      if (spot.distanceToSquared(from) < b.radius * b.radius * 1.2) continue;
      if (sweep(from, to, spot, b.radius * 0.95) >= 0) return false;
    }
    return true;
  }

  private stepBlasts(dt: number): void {
    for (let i = 0; i < this.blasts.length; i++) {
      const live = this.blasts[i]!;
      const { blast, side, at } = live;
      const ends = (live.left -= dt) <= 0;
      const everyone = [this.ship.body, ...this.bodies];
      for (const b of everyone) {
        if (b.hp <= 0 || b === this.ship.held || b.kind.take || (b.side === side && side !== 'none')) continue;
        // A shriek is for foes. If it broke crystals too, the panic button would set off everything around you.
        if (blast.cause === 'shriek' && b.side === 'none') continue;
        const d = Math.max(0, b.at.distanceTo(at) - b.radius);
        if (d > blast.radius) continue;
        const near = 1 - d / blast.radius;
        // Heavy things move less. A lasting blast pushes every step, an explosion once.
        const push = blast.push * near * (6 / (6 + b.radius)) * (blast.lasts > 0 ? dt : 1);
        if (b.maxHp !== Infinity && (b !== this.ship.body || blast.push > 0)) b.velocity.addScaledVector(n.subVectors(b.at, at).normalize(), push);
        if (blast.lasts > 0 && !ends) {
          if (b.side === 'them') b.stun = Math.max(b.stun, 0.2);
          continue;
        }
        if (b.side === 'them') b.stun = Math.max(b.stun, blast.stun);
        // Our own blasts never hurt us.
        if (b === this.ship.body && side === 'us') continue;
        this.hurt(b, blast.damage * (0.4 + 0.6 * near), blast.cause, at, live.by);
      }
      if (side === 'us' && (blast.cause === 'shriek' || blast.cause === 'hole')) this.quench(at, blast.radius);
      if (!ends) continue;
      if (blast.lasts > 0) this.events.push({ type: 'blast', at: at.clone(), blast, side, ended: true });
      this.blasts.splice(i--, 1);
    }
  }

  /** Things to take in order, the nearest structure, or the most pressing foe. It holds still for a moment so it never flickers. */
  private point(dt: number): void {
    this.markerAge += dt;
    const left = this.marks.filter(standing);
    const kept = this.marker && this.marker.hp > 0 && left.includes(this.marker);
    if (kept && this.markerAge < 1.5) return;
    const takes = left.filter((b) => b.kind.take);
    const inOrder = takes[0]?.kind.name === 'ring' || takes[0]?.kind.name === 'shard';
    const from = this.ship.body.at;
    const rank = (b: Body): number => b.at.distanceTo(from) * (b.turn > 0 ? 0.5 : 1);
    const next = inOrder ? takes[0]! : left.reduce<Body | null>((best, b) => (!best || rank(b) < rank(best) ? b : best), null);
    if (next !== this.marker) [this.marker, this.markerAge] = [next, 0];
  }

  private stepGoal(): void {
    if (!this.goal || this.marksLeft() > 0) return;
    const next = this.goal.more?.(this);
    if (next) return void this.marks.push(...next);
    this.goal = null;
    this.events.push({ type: 'cue', name: 'goal' });
  }

  /** The goal opens with the next step, so that what it brings on is among that step's events. */
  begin(goal: Goal): void {
    this.goal = goal;
    this.opening = true;
  }
  private opening = false;

  marksLeft(): number {
    return this.marks.filter(standing).length;
  }

  /** Whether a gate in the tunnel stops a shot on its way from `from` to `s.at`. Glass breaks. */
  gateStops(from: Vector3, s: Pick<Shot, 'at' | 'side' | 'damage' | 'cause'>): boolean {
    const { gates, tunnel } = this.warp!;
    for (const gate of gates) {
      if (gate.hp <= 0 || Math.abs(gate.s - this.warp!.s) > 700) continue;
      tunnel.place(gate.s, 0, 0, p, heading);
      n.set(0, 0, -1).applyQuaternion(heading);
      const [a, b] = [v.subVectors(from, p).dot(n), v.subVectors(s.at, p).dot(n)];
      if (a > 0 || b < 0) continue;
      const cross = v.lerpVectors(from, s.at, a === b ? 0 : a / (a - b)).sub(p);
      const [x, y] = [cross.dot(q2.set(1, 0, 0).applyQuaternion(heading)), cross.dot(q2.set(0, 1, 0).applyQuaternion(heading))];
      if (Math.hypot(x, y) > TUNNEL + 5 || !gateSolid(gate, x, y, this.time, 0)) continue;
      const at = p.clone().add(cross);
      if (gate.kind === 'pane' && s.side === 'us' && (gate.hp -= s.damage) <= 0) this.events.push({ type: 'cue', name: 'pane', at, n: gate.s });
      else if (s.cause !== 'arc') this.events.push({ type: 'ward', at });
      return true;
    }
    return false;
  }
}
const heading = new Quaternion();
const q2 = new Vector3();
