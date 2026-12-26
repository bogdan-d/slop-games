import { Quaternion, Vector3 } from 'three';
import { aimError, approach, clamp, facing, intercept, onSphere, rand } from '../core/math.ts';
import { solid, TUNNEL } from './gates.ts';
import { MISSILE, PEARL, tossBlast } from './things.ts';
import type { Blame, Blast, Body, Boon, Stats } from './types.ts';
import { type Controls, SECTOR, type World } from './world.ts';

const CRUISE = 74;
const BOOST = 200;
/** A tap of the wing key throws the ship sideways this fast, untouchable. */
const KICK = { speed: 330, seconds: 0.2, cost: 26 };
const PITCH_LIMIT = 1.45;
/** World speed while missile locks are being painted. */
const SLOW = 0.28;
const BOLT = 640;
const TOSS = 400;
/** How far the Arc jumps from the gun. */
const REACH = 240;
/** Energy for a full flock of missiles. */
const FLOCK = 84;

export const WEAPONS = [
  { name: 'Pulse', cost: 0 },
  { name: 'Scatter', cost: 16 },
  { name: 'Arc', cost: 26 },
  { name: 'Rail', cost: 30 },
] as const;

const BASE: Stats = {
  barrels: 2, pellets: 12, chains: 3, railCharge: 1.1, locks: 6, toss: 1, ram: 0, shriekEvery: 16, shriekRadius: 170, holeKills: 22,
  feathers: 5, regen: 1, wing: 1, reach: 1, haste: 1, cost: 1, points: 1, mirror: false,
};

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const [aim, wish, tmp, lead] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const turn = new Quaternion();

/** The Magpie: how it flies, what it can take, and everything it can do to others. */
export class Ship {
  readonly body: Body = {
    id: 0, kind: { name: 'ship', hp: 1, radius: 4, solid: true }, side: 'us', at: new Vector3(), velocity: new Vector3(), facing: new Quaternion(),
    radius: 4, hp: 1, maxHp: 1, armed: false, stun: 0, turn: 0, warded: false, charge: 0, flash: 0, fuse: 0, burst: null, prey: null, think: null, spin: 0, axis: Y,
  };
  readonly forward = new Vector3(0, 0, -1);
  readonly right = new Vector3(1, 0, 0);
  readonly up = new Vector3(0, 1, 0);
  yaw = 0;
  pitch = 0;

  shield = 100;
  feathers = BASE.feathers;
  /** Seconds in which nothing can touch us. */
  grace = 0;
  /** Seconds since the last hit, and what it was. */
  quiet = 99;
  hurtBy: Blame = 'rock';

  /** Guns and missiles draw on this. */
  energy = 100;
  /** Kicks and boost draw on this. */
  wing = 100;
  kick = 0;
  boosting = false;
  private sinceRam = 9;
  /** Time is slowed while locks are painted. */
  slow = false;

  weapon = 0;
  /** Too little energy for the chosen gun, so the trigger fires Pulse until there is some again. */
  spent = false;
  private reload = 0;
  private gun: 0 | 1 = 0;
  /** 0 to 1: how ready the rail is. */
  rail = 1;
  /** Seconds until Shriek is ready. */
  shriek = 0;
  /** 0 to 1: how charged the singularity is. */
  hole = 0;

  held: Body | null = null;
  readonly locks: Body[] = [];
  private lockWait = 0;
  /** What the Talon would take right now. */
  grabbable: Body | null = null;
  private facingTo: Body | null = null;

  readonly boons: { boon: Boon; left: number }[] = [];
  stats: Stats = { ...BASE };

  private readonly w: World;
  constructor(world: World) {
    this.w = world;
  }

  add(boon: Boon): void {
    const running = boon.seconds < Infinity && this.boons.find((b) => b.boon.id === boon.id);
    if (running) running.left = boon.seconds;
    else this.boons.push({ boon, left: boon.seconds });
    this.w.events.push({ type: 'boon', boon });
  }

  /** Clears whatever belongs to the sector just left. Upgrades and feathers stay. */
  settle(at: Vector3, yaw: number, pitch = 0): void {
    this.body.at.copy(at);
    this.body.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = pitch;
    this.held = this.grabbable = this.facingTo = null;
    this.locks.length = 0;
    this.shield = 100;
    this.energy = this.wing = 100;
    this.kick = this.reload = 0;
    this.grace = 1.5;
    this.orient();
  }

  /** Works out this step's stats and returns how fast the world runs. */
  begin(controls: Controls): number {
    this.stats = { ...BASE };
    for (const { boon } of this.boons) boon.apply(this.stats);
    this.feathers = Math.min(this.feathers, this.stats.feathers);
    // It takes a fresh press to start, so running dry ends it for good instead of making time stutter.
    if (controls.pressed('swarm')) {
      this.slow = this.energy >= 12;
      if (!this.slow) this.denied();
    } else if (!controls.isHeld('swarm') || this.energy <= 0) this.slow = false;
    return this.slow ? SLOW : 1;
  }

  step(dt: number, real: number, c: Controls): void {
    for (let i = this.boons.length - 1; i >= 0; i--) if ((this.boons[i]!.left -= dt) <= 0) this.boons.splice(i, 1);
    this.look(real, c);
    this.fly(dt, c);
    this.recover(dt, real);
    this.grabbable = this.held ? null : this.pick(0.3, 230 * this.stats.reach, (b) => !!b.kind.loose && b.side !== 'us' && b.radius <= 8.5 && !b.warded);
    // Treasure on its way in is not for throwing.
    if (c.pressed('talon') && !this.held?.kind.take) this.held ? this.toss() : this.grab();
    this.hold(dt);
    this.paint(real);
    if (c.pressed('shriek')) this.useShriek();
    if (c.pressed('singularity')) this.useHole();
    this.guns(dt, c);
  }

  private orient(): void {
    this.body.facing.setFromAxisAngle(Y, this.yaw).multiply(turn.setFromAxisAngle(X, this.pitch));
    this.forward.set(0, 0, -1).applyQuaternion(this.body.facing);
    this.right.set(1, 0, 0).applyQuaternion(this.body.facing);
    this.up.set(0, 1, 0).applyQuaternion(this.body.facing);
  }

  /** The mouse is never slowed: that is what makes slow motion worth having. */
  private look(real: number, c: Controls): void {
    if (c.pressed('face')) this.facingTo = this.w.marker;
    if (this.facingTo) {
      tmp.subVectors(this.facingTo.at, this.body.at).normalize();
      const [yaw, pitch] = [Math.atan2(-tmp.x, -tmp.z), Math.asin(clamp(tmp.y, -1, 1))];
      const away = Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw));
      this.yaw = approach(this.yaw, this.yaw + away, 0.09, real);
      this.pitch = approach(this.pitch, pitch, 0.09, real);
      if (this.facingTo.hp <= 0 || Math.abs(away) + Math.abs(pitch - this.pitch) < 0.03 || Math.abs(c.look.x) + Math.abs(c.look.y) > 1.2 * real) this.facingTo = null;
    }
    this.yaw -= c.look.x;
    this.pitch = clamp(this.pitch + c.look.y, -PITCH_LIMIT, PITCH_LIMIT);
    this.orient();
  }

  private fly(dt: number, c: Controls): void {
    const { warp } = this.w;
    const v = this.body.velocity;
    wish.copy(this.right).multiplyScalar(c.move.x).addScaledVector(this.forward, warp ? 1 : c.move.y);
    const still = wish.lengthSq() < 0.01;
    if (still && c.isHeld('boost')) wish.copy(this.forward);
    if (wish.lengthSq() > 1) wish.normalize();

    if (c.pressed('boost')) {
      if (this.wing >= KICK.cost) {
        this.wing -= KICK.cost;
        this.kick = KICK.seconds;
        this.grace = Math.max(this.grace, KICK.seconds + 0.12);
        // In the tunnel forward motion is a given, so a kick is always sideways when a side is held.
        const dir = warp && c.move.x ? tmp.copy(this.right).multiplyScalar(c.move.x) : tmp.copy(still ? this.forward : wish).normalize();
        v.copy(dir).multiplyScalar(KICK.speed);
        if (warp) v.addScaledVector(this.forward, warp.speed);
        this.w.events.push({ type: 'cue', name: 'kick' });
      } else this.denied();
    }
    this.kick = Math.max(0, this.kick - dt);
    this.boosting = this.kick <= 0 && c.isHeld('boost') && this.wing > 0;
    if (this.boosting) this.wing = Math.max(0, this.wing - 24 * dt);
    else if (!c.isHeld('boost')) this.wing = Math.min(100, this.wing + 26 * this.stats.wing * dt);

    if (this.kick <= 0) {
      const speed = warp ? warp.speed * (this.boosting ? 1.35 : 1) : this.boosting ? BOOST : CRUISE;
      const tau = this.boosting ? 0.18 : still ? 0.38 : 0.22;
      v.lerp(wish.multiplyScalar(speed), 1 - Math.exp(-dt / tau));
    }
    this.body.at.addScaledVector(v, dt);
    if (warp) this.keepInTunnel(dt);
    else this.keepInSector(dt);
  }

  /** A soft wall: it pushes harder the deeper you go, so you glide along it. */
  private keepInSector(dt: number): void {
    const d = this.body.at.length();
    if (d < SECTOR - 20) return;
    const out = tmp.copy(this.body.at).divideScalar(d);
    const outward = this.body.velocity.dot(out);
    if (outward > 0) this.body.velocity.addScaledVector(out, -outward * Math.min(1, dt * 9));
    if (d > SECTOR) this.body.at.addScaledVector(out, (SECTOR - d) * Math.min(1, dt * 6));
  }

  private keepInTunnel(dt: number): void {
    const warp = this.w.warp!;
    const before = warp.tunnel.locate(this.body.at, warp.s);
    // Follow the bends for the player: they only steer around what is in the way.
    const [was, now] = [warp.tunnel.heading(warp.s), warp.tunnel.heading(before.s)];
    const swing = Math.atan2(Math.sin(now.yaw - was.yaw), Math.cos(now.yaw - was.yaw));
    const off = Math.atan2(Math.sin(this.yaw - was.yaw), Math.cos(this.yaw - was.yaw));
    this.yaw += swing + approach(off, 0, 0.9, dt) - off;
    this.pitch = approach(this.pitch + now.pitch - was.pitch, now.pitch, 0.9, dt);
    const reach = TUNNEL - 3;
    const r = Math.hypot(before.x, before.y);
    if (r > reach) {
      warp.tunnel.place(before.s, (before.x / r) * reach, (before.y / r) * reach, tmp, turn);
      this.body.at.copy(tmp);
      this.w.events.push({ type: 'cue', name: 'scrape', at: tmp.clone() });
    }
    for (const gate of warp.gates) {
      if (gate.passed || gate.s > before.s) continue;
      gate.passed = true;
      if (gate.hp <= 0) continue;
      if (solid(gate, before.x, before.y, this.w.time)) {
        gate.hp = 0;
        this.hurt(34, tmp.copy(this.body.at).addScaledVector(this.forward, 5), 'gate');
        this.w.events.push({ type: 'bump', at: this.body.at.clone(), speed: 150 });
        this.w.events.push({ type: 'cue', name: 'pane', at: this.body.at.clone(), n: gate.s });
      } else if (solid(gate, before.x, before.y, this.w.time, 6.5)) {
        this.w.score += 250;
        this.w.events.push({ type: 'say', text: 'Close shave', style: '+250' });
      }
    }
    warp.s = before.s;
  }

  /** Something solid is in the way: slide along it. Only a real crash hurts. */
  slide(other: Body, spot: Vector3): void {
    const { at, velocity } = this.body;
    const out = tmp.subVectors(at, spot);
    const d = out.length() || 1;
    out.divideScalar(d);
    at.copy(spot).addScaledVector(out, other.radius + this.body.radius);
    const closing = -(velocity.dot(out) - other.velocity.dot(out));
    if (closing <= 0) return;
    velocity.addScaledVector(out, closing);
    const small = other.radius < 9;
    if (small && other.maxHp !== Infinity) other.velocity.addScaledVector(out, -closing * 0.6);
    if (this.boosting && this.stats.ram > 0 && other.side === 'them') {
      // One blow per ram: leaning on something big is not a weapon.
      if (this.sinceRam > 0.6) this.w.hurt(other, this.stats.ram, 'ram', spot);
      this.sinceRam = 0;
      return;
    }
    // One rule for players: only boosting into things hurts.
    if (closing < 100) return;
    this.w.events.push({ type: 'bump', at: at.clone().addScaledVector(out, -this.body.radius), speed: closing });
    this.hurt(25, spot, other.side === 'them' ? other.kind.name : 'rock');
    if (small) this.w.hurt(other, closing, 'crash', spot);
  }

  hurt(amount: number, from: Vector3, by: Blame): void {
    if (this.grace > 0 || this.body.hp <= 0) return;
    // A warp run is a ride: it can strip the shield but never a feather.
    if (this.w.warp && this.shield <= 0) return;
    this.quiet = 0;
    this.hurtBy = by;
    if (this.shield > 0) {
      this.shield = Math.max(0, this.shield - amount);
      if (this.shield === 0) {
        this.grace = 0.5;
        this.w.events.push({ type: 'cue', name: 'shieldDown' });
      }
      this.w.events.push({ type: 'hurt', amount, from: from.clone(), feather: false });
      return;
    }
    this.feathers--;
    // Losing one buys room to breathe: half the shield back and the nearest shots gone.
    this.grace = 1.2;
    this.shield = 50;
    this.w.quench(this.body.at, 60);
    this.w.times = Math.max(1, this.w.times / 2);
    this.w.events.push({ type: 'hurt', amount, from: from.clone(), feather: true });
    if (this.feathers <= 0) this.body.hp = 0;
  }

  private recover(dt: number, real: number): void {
    this.grace = Math.max(0, this.grace - dt);
    this.sinceRam += dt;
    this.quiet += dt;
    if (this.quiet > 3.5 && this.shield < 100) {
      if (this.shield === 0) this.w.events.push({ type: 'cue', name: 'shieldBack' });
      this.shield = Math.min(100, this.shield + 28 * this.stats.regen * dt);
    }
    if (this.slow) this.energy = Math.max(0, this.energy - 22 * this.stats.cost * real);
    else this.energy = Math.min(100, this.energy + 14 * dt);
    if (this.shriek > 0 && (this.shriek = Math.max(0, this.shriek - dt)) === 0) this.w.events.push({ type: 'cue', name: 'ready' });
    this.rail = Math.min(1, this.rail + (dt * this.stats.haste) / this.stats.railCharge);
  }

  /** A kill feeds the guns and the singularity. */
  reward(foe: Body): void {
    this.energy = Math.min(100, this.energy + clamp((foe.kind.score ?? 0) / 25, 2, 16));
    const before = this.hole;
    this.hole = Math.min(1, this.hole + clamp((foe.kind.score ?? 0) / 150, 0.35, 3) / this.stats.holeKills);
    if (before < 1 && this.hole >= 1) this.w.events.push({ type: 'cue', name: 'ready' });
  }

  private denied(): void {
    this.w.events.push({ type: 'cue', name: 'denied' });
  }

  /** The best match near the crosshair: smallest angle off the nose, with big things easier to pick. */
  private pick(cone: number, range: number, fits: (b: Body) => boolean, shotSpeed = Infinity): Body | null {
    let [best, least] = [null as Body | null, Infinity];
    for (const b of this.w.bodies) {
      if (b.hp <= 0 || b === this.held || !fits(b)) continue;
      const d = tmp.subVectors(b.at, this.body.at).length();
      if (d > range + b.radius) continue;
      const off = shotSpeed === Infinity ? tmp.angleTo(this.forward) : aimError(this.body.at, this.forward, b.at, intercept(this.body.at, b.at, b.velocity, shotSpeed, lead));
      const angle = Math.max(0, off - Math.atan(b.radius / d));
      if (angle < cone && angle + d * 0.0001 < least) [best, least] = [b, angle + d * 0.0001];
    }
    return best;
  }

  /** Fills `aim` with the direction from `from` to what the crosshair means, bending to a moving foe near it. */
  private aimFrom(from: Vector3, cone: number, range: number, speed: number, locks = false): Body | null {
    const foe = this.pick(cone, range, (b) => b.side === 'them' || (locks && !!b.kind.proof), speed);
    if (foe) intercept(from, foe.at, foe.velocity, speed, aim).sub(from).normalize();
    else aim.copy(this.body.at).addScaledVector(this.forward, 600).sub(from).normalize();
    return foe;
  }

  /** World position of a gun. */
  muzzle(side: 0 | 1, out: Vector3): Vector3 {
    return out.copy(this.body.at).addScaledVector(this.right, side ? 2.15 : -2.15).addScaledVector(this.up, -0.85).addScaledVector(this.forward, 2.5);
  }

  private guns(dt: number, c: Controls): void {
    ([0, 1, 2, 3] as const).forEach((i) => c.pressed(`weapon${(i + 1) as 1 | 2 | 3 | 4}`) && this.select(i));
    if (c.pressed('next')) this.select((this.weapon + 1) % 4);
    if (c.pressed('previous')) this.select((this.weapon + 3) % 4);
    this.reload -= dt * this.stats.haste;
    // The trigger never goes dead: out of energy it fires Pulse, and goes back once there is some to spend.
    const cost = WEAPONS[this.weapon]!.cost * this.stats.cost;
    if (this.energy >= 30 || cost === 0) this.spent = false;
    else if (this.energy < (this.weapon === 2 ? 1 : cost)) this.spent = true;
    const gun = this.spent ? 0 : this.weapon;
    if (!c.isHeld('fire') || this.slow) return;
    if (gun === 2) return this.arc(dt, cost);
    if (this.reload > 0 || (gun === 3 && this.rail < 1)) return;
    if (gun > 0) this.energy -= cost;
    const from = this.muzzle(this.gun, new Vector3());
    if (gun === 0) {
      // Carry over what is left of the last frame, so the rate is the same on every screen.
      this.reload = Math.max(this.reload, -dt * this.stats.haste) + 1 / 11;
      this.aimFrom(from, 0.05, 700, BOLT);
      for (let i = 1; i < this.stats.barrels; i++) {
        const dir = i === 1 ? aim : aim.clone().addScaledVector(this.right, (i % 2 ? -1 : 1) * 0.028 * Math.ceil((i - 1) / 2)).normalize();
        this.w.shoot(this.body, from, dir, BOLT, 8, 0.9, 'pulse');
      }
      this.w.events.push({ type: 'fire', gun: 0, side: this.gun });
      this.gun = this.gun ? 0 : 1;
    } else if (gun === 1) {
      this.reload = 0.55;
      this.aimFrom(this.body.at, 0.07, 190, 520);
      const dir = aim.clone();
      for (let i = 0; i < this.stats.pellets; i++) {
        this.muzzle((i % 2) as 0 | 1, from);
        this.w.shoot(this.body, from, tmp.copy(dir).add(onSphere(wish, rand(0, 0.075))), 520 * rand(0.9, 1.1), 10, 1, 'scatter', 0.36);
      }
      this.w.events.push({ type: 'fire', gun: 1, side: 2 });
    } else this.fireRail();
  }

  private select(i: number): void {
    this.weapon = i;
    this.spent = false;
    this.reload = Math.max(this.reload, 0.12);
  }

  /** Lightning that finds its own way from foe to foe. */
  private arc(dt: number, cost: number): void {
    this.energy = Math.max(0, this.energy - cost * dt);
    this.muzzle(this.gun, tmp);
    const from = tmp.clone();
    const hit: Body[] = [];
    let next = this.pick(0.24, REACH, (b) => b.side === 'them' && this.w.sees(this.body.at, b.at, b));
    let power = 85 * this.stats.haste;
    while (next && hit.length <= this.stats.chains) {
      this.w.beam('us', from, next.at, 0.3, 0, 'arc');
      this.w.hurt(next, power * dt, 'arc', next.at);
      if (next.maxHp <= 100) next.stun = Math.max(next.stun, 0.25);
      hit.push(next);
      from.copy(next.at);
      power *= 0.75;
      next = this.w.bodies.reduce<Body | null>((best, b) => {
        const d = b.at.distanceTo(from);
        return b.side === 'them' && b.hp > 0 && !hit.includes(b) && d < 85 && (!best || d < best.at.distanceTo(from)) ? b : best;
      }, null);
    }
    // Nothing in reach: the spark still leaps, so the trigger never feels dead.
    if (hit.length === 0) {
      this.w.beam('us', from, this.body.at.clone().addScaledVector(this.forward, rand(50, 90)).add(onSphere(wish, 12)), 0.2, 0, 'arc');
      if (this.w.warp) this.w.gateStops(from, { at: this.body.at.clone().addScaledVector(this.forward, REACH), side: 'us', damage: power * dt, cause: 'arc' });
    }
    if (this.reload <= 0) {
      this.reload = 0.05;
      this.gun = this.gun ? 0 : 1;
      this.w.events.push({ type: 'fire', gun: 2, side: this.gun });
    }
  }

  /** One line through everything in the way, except rock too big to pierce. */
  private fireRail(): void {
    this.rail = 0;
    const from = this.body.at;
    this.aimFrom(from, 0.055, 950, 1e5);
    const dir = aim.clone();
    let length = 950;
    const struck: { b: Body; d: number }[] = [];
    for (const b of this.w.bodies) {
      if (b.hp <= 0 || b.side === 'us' || !b.kind.solid) continue;
      const along = tmp.subVectors(b.at, from).dot(dir);
      if (along < 0 || along > length) continue;
      const off = tmp.addScaledVector(dir, -along).length();
      if (off > b.radius + 1.6) continue;
      if (b.side === 'none' && b.radius > 12) length = Math.min(length, along - Math.sqrt(Math.max(0, b.radius ** 2 - off ** 2)));
      struck.push({ b, d: along });
    }
    let kills = 0;
    for (const { b, d } of struck) {
      if (d > length + b.radius) continue;
      const mine = b.side === 'them';
      this.w.hurt(b, 170, 'rail', tmp.copy(from).addScaledVector(dir, d - b.radius));
      if (mine && b.hp <= 0) kills++;
    }
    if (kills > 1) {
      const bonus = kills * kills * 100;
      this.w.score += bonus;
      this.w.events.push({ type: 'say', text: `Skewered ${kills}`, style: `+${bonus}` });
    }
    const to = from.clone().addScaledVector(dir, length);
    if (this.w.warp) this.w.gateStops(from, { at: to, side: 'us', damage: 170, cause: 'rail' });
    this.w.events.push({ type: 'rail', from: this.muzzle(0, new Vector3()), to });
    this.w.events.push({ type: 'fire', gun: 3, side: 2 });
  }

  /** Paints foes near the crosshair while time is slow. Letting go launches one missile at each. */
  private paint(real: number): void {
    if (this.slow) {
      this.lockWait -= real;
      // A full flock costs the same however large it is, so more locks are never a worse deal.
      const price = (FLOCK / this.stats.locks) * this.stats.cost;
      if (this.lockWait > 0 || this.locks.length >= this.stats.locks || this.energy < price) return;
      // A tough foe can be painted more than once.
      const foe = this.pick(0.16, 520, (b) => b.side === 'them' && this.locks.filter((l) => l === b).length < Math.max(1, Math.ceil(b.hp / 45)));
      if (!foe) return;
      this.locks.push(foe);
      this.lockWait = Math.max(this.lockWait, -real) + 0.07;
      this.energy -= price;
      this.w.events.push({ type: 'cue', name: 'lock', n: this.locks.length });
      return;
    }
    if (this.locks.length === 0) return;
    this.locks.forEach((foe, i) => {
      const m = this.w.spawn(MISSILE, 'us', this.muzzle((i % 2) as 0 | 1, tmp));
      m.armed = true;
      m.velocity.copy(this.forward).multiplyScalar(110).add(this.body.velocity).addScaledVector(this.right, (i % 2 ? 1 : -1) * rand(30, 75)).addScaledVector(this.up, rand(-20, 70));
      m.prey = foe;
    });
    this.locks.length = 0;
    this.lockWait = 0;
    this.w.events.push({ type: 'cue', name: 'launch' });
  }

  private grab(): void {
    const b = this.grabbable;
    if (!b) return this.denied();
    this.held = b;
    b.side = 'us';
    b.armed = false;
    b.fuse = 0;
    this.w.events.push({ type: 'grab', body: b });
  }

  /** Reels the catch in and keeps it below the crosshair, where it also stops a few shots. */
  private hold(dt: number): void {
    const b = this.held;
    if (!b) return;
    if (b.hp <= 0) return void (this.held = null);
    // Always the same size in view, and always clear of the crosshair.
    const d = Math.max(15, b.radius * 6.5);
    wish.copy(this.body.at).addScaledVector(this.forward, d).addScaledVector(this.right, d * 0.3).addScaledVector(this.up, -d * 0.19);
    b.at.lerp(wish, 1 - Math.exp(-dt / 0.11));
    b.velocity.copy(this.body.velocity);
    this.w.beam('us', this.muzzle(1, tmp).addScaledVector(this.forward, 5).addScaledVector(this.up, -1.4), b.at, 0.3, 0, 'tether');
    if (b.kind.take && b.at.distanceTo(wish) < 14) {
      this.held = null;
      this.w.take(b);
    }
  }

  private toss(): void {
    const b = this.held!;
    this.held = null;
    this.aimFrom(b.at, 0.16, 520, TOSS, true);
    b.velocity.copy(aim).multiplyScalar(TOSS);
    b.armed = true;
    // A thrown thing is just weight, and goes off sooner or later. Only missiles and pearls keep a will of their own.
    if (b.kind !== MISSILE && b.kind !== PEARL) [b.think, b.fuse] = [null, 2.5];
    const blast: Blast = tossBlast(b, this.stats.toss);
    // A black hole stays a black hole, however hard it is thrown.
    if (!b.burst || (b.burst.cause !== 'hole' && b.burst.damage < blast.damage)) b.burst = blast;
    b.spin = 6;
    this.w.events.push({ type: 'throw', body: b });
  }

  private useShriek(): void {
    if (this.shriek > 0) return this.denied();
    this.shriek = this.stats.shriekEvery;
    this.w.explode({ cause: 'shriek', radius: this.stats.shriekRadius, damage: 40, push: 90, stun: 2.4, lasts: 0 }, 'us', this.body.at, 'ship');
    this.w.events.push({ type: 'cue', name: 'shriek' });
  }

  private useHole(): void {
    if (this.hole < 1) return this.denied();
    this.hole = 0;
    const pearl = this.w.spawn(PEARL, 'us', tmp.copy(this.body.at).addScaledVector(this.forward, 9));
    pearl.velocity.copy(this.forward).multiplyScalar(170);
    pearl.armed = true;
    facing(this.forward, pearl.facing);
    this.w.events.push({ type: 'cue', name: 'hole' });
  }
}
