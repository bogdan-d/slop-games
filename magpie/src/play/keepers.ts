import { Quaternion, Vector3 } from 'three';
import { clamp, facing, intercept, onSphere, rand } from '../core/math.ts';
import { MISSILE, PEARL } from './things.ts';
import type { Body, Kind } from './types.ts';
import type { World } from './world.ts';

// Scratch space of the minds below. `steer` and `spine` run in the middle of a thought, so they have their own.
const [gap, dir, spot, aim] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const [want, out, near, around] = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const [keel, reach] = [new Vector3(), new Vector3()];
const turned = new Quaternion();
const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);

/** Eases towards a wished velocity, going round rocks and keeping off its friends. */
export function steer(w: World, self: Body, wish: Vector3, tau: number, dt: number): void {
  const top = self.kind.speed!;
  want.copy(wish).clampLength(0, top);
  for (const b of w.bodies) {
    const rock = b.side === 'none' && b.kind.solid;
    if (b === self || b.hp <= 0 || !(rock || b.side === self.side)) continue;
    out.subVectors(self.at, w.nearest(b, self.at, near));
    const room = out.length() - b.radius - self.radius;
    const care = rock ? 30 : 6;
    if (room > care) continue;
    out.normalize();
    const urge = 1 - Math.max(0, room) / care;
    const into = -want.dot(out);
    if (rock && into > 0) {
      want.addScaledVector(out, into * urge);
      // Dead behind it nothing is left of the wish, so pick a way round instead of hanging there.
      if (want.length() < top * 0.4) want.addScaledVector(around.crossVectors(out, Y).normalize(), top * urge);
    }
    want.addScaledVector(out, top * urge * (rock ? 0.7 : 1.4));
  }
  self.velocity.lerp(want.clampLength(0, top * 1.3), 1 - Math.exp(-dt / tau));
}

export const nose = (self: Body, along: Vector3, tau: number, dt: number): void => {
  if (along.lengthSq() > 1e-6) self.facing.slerp(facing(along, turned), 1 - Math.exp(-dt / tau));
};

/** A place in front of the prey's nose: Keepers fight where they can be seen. */
const station = (prey: Body, offset: Vector3, out: Vector3): Vector3 => out.copy(offset).applyQuaternion(prey.facing).add(prey.at);
const newStation = (out: Vector3, near: number, far: number, wide = 1): Vector3 => out.set(rand(-1, 1) * far * 0.6 * wide, rand(-0.3, 0.42) * far * 0.7, -rand(near, far));

/**
 * Fires one bolt or orb. `lead` 0 aims at the prey, 1 at where it will be: a burst that sweeps from one to the
 * other always threatens someone flying straight, and always misses someone who turns.
 */
function fire(w: World, self: Body, prey: Body, what: 'bolt' | 'orb', lead: number, turnAside?: Vector3): void {
  const { speed, damage, radius } = what === 'bolt' ? { speed: 150, damage: 12, radius: 1.4 } : { speed: 92, damage: 24, radius: 3.2 };
  intercept(self.at, prey.at, prey.velocity, speed, aim).lerp(prey.at, 1 - lead).add(onSphere(dir, 1.5));
  aim.sub(self.at).normalize();
  if (turnAside) aim.add(turnAside).normalize();
  w.shoot(self, dir.copy(self.at).addScaledVector(aim, self.radius), aim, speed, damage, radius, 'foe', 6);
}

/** Small, many, and they dive. */
export const MITE: Kind = {
  name: 'mite', hp: 16, radius: 3.4, score: 50, speed: 112, loose: true, solid: true,
  burst: { cause: 'foe', radius: 11, damage: 20, push: 14, stun: 0, lasts: 0 },
  mind(self, w) {
    const phase = rand(0, 6.28);
    const orbit = rand(45, 120);
    let [clock, dive, rest] = [phase, 0, rand(1, 4)];
    return (dt) => {
      const prey = w.enemyOf(self);
      if (!prey) return;
      clock += dt;
      gap.subVectors(prey.at, self.at);
      const d = gap.length();
      if (dive > 0) {
        dive -= dt;
        // It flares and hangs for half a second before it comes.
        const winding = dive > 1.8;
        self.charge = 1;
        self.armed = !winding;
        nose(self, gap, 0.1, dt);
        const wish = gap.addScaledVector(prey.velocity, 0.45).setLength(winding ? -18 : 150);
        self.velocity.lerp(wish, 1 - Math.exp(-dt / (winding ? 0.2 : 0.3)));
        if (dive <= 0 || (!winding && d > 260)) {
          [dive, rest] = [0, rand(1.5, 3.5) * w.pressure.pace];
          self.charge = 0;
          self.armed = false;
        }
        return;
      }
      rest -= dt;
      if (rest <= 0 && d < 240 && w.takeTurn(self, 2.3, true)) {
        dive = 2.3;
        w.events.push({ type: 'shot', body: self, what: 'arm' });
        return;
      }
      spot.set(Math.cos(clock * 1.3 + phase) * orbit, Math.sin(clock * 1.7 + phase * 2) * orbit * 0.55, -115 + Math.sin(clock * 1.1) * 45);
      const wish = station(prey, spot, dir).sub(self.at).multiplyScalar(1.7);
      steer(w, self, wish, 0.35, dt);
      nose(self, self.velocity, 0.15, dt);
    };
  },
};

/** Fast strafing runs: line up, two bursts of three, break away. */
export const SHRIKE: Kind = {
  name: 'shrike', hp: 72, radius: 6, score: 150, speed: 98, solid: true,
  mind(self, w) {
    const post = newStation(new Vector3(), 120, 200);
    const escape = new Vector3();
    let [move, wait, wind, shots, next, away] = [rand(2, 4), rand(0.2, 1.4), 0, 0, 0, 0];
    return (dt) => {
      const prey = w.enemyOf(self);
      if (!prey) return;
      gap.subVectors(prey.at, self.at);
      const d = gap.length();
      if (away > 0) {
        away -= dt;
        steer(w, self, escape, 0.3, dt);
        return nose(self, self.velocity, 0.18, dt);
      }
      if (shots > 0) {
        nose(self, intercept(self.at, prey.at, prey.velocity, 140, aim).sub(self.at), 0.08, dt);
        steer(w, self, dir.copy(gap).setLength(d > 90 ? 62 : -20), 0.5, dt);
        wind -= dt;
        self.charge = Math.min(1, 1 - wind / 0.55);
        if (wind > 0 || (next -= dt) > 0) return;
        fire(w, self, prey, 'bolt', 1.15 - ((shots - 1) % 5) * 0.25);
        w.events.push({ type: 'shot', body: self, what: 'bolt' });
        next += 0.09;
        shots--;
        if (shots === 5) wind = 0.5;
        if (shots === 0) {
          self.charge = 0;
          away = rand(1.3, 2.2);
          wait = rand(0.5, 1.6) * w.pressure.pace;
          escape.crossVectors(gap, onSphere(dir)).setLength(98).addScaledVector(gap.normalize(), -30);
        }
        return;
      }
      if ((move -= dt) <= 0) {
        move = rand(2, 4);
        newStation(post, 120, 200);
      }
      steer(w, self, station(prey, post, dir).sub(self.at).multiplyScalar(1.3), 0.4, dt);
      nose(self, d < 260 ? gap : self.velocity, 0.2, dt);
      wait -= dt;
      if (wait <= 0 && d < 290 && w.sees(self.at, prey.at, prey) && w.takeTurn(self, 2.4)) [shots, wind, next] = [10, 0.55, 0];
    };
  },
};

/** Slow and heavy. Rings of orbs to weave through, then missiles worth stealing. */
export const BEATER: Kind = {
  name: 'beater', hp: 340, radius: 11, score: 400, speed: 40, solid: true,
  // Its heart is a black hole. Grab it and throw it at the next wave.
  leaves: () => PEARL,
  mind(self, w) {
    const post = newStation(new Vector3(), 150, 220, 0.7);
    let [wait, wind, volley, move] = [rand(1.5, 3), 0, 0, rand(4, 7)];
    return (dt) => {
      const prey = w.enemyOf(self);
      if (!prey) return;
      gap.subVectors(prey.at, self.at);
      const d = gap.length();
      if ((move -= dt) <= 0) {
        move = rand(5, 8);
        newStation(post, 150, 220, 0.7);
      }
      steer(w, self, station(prey, post, dir).sub(self.at), 0.9, dt);
      nose(self, gap, 0.6, dt);
      if (wind > 0) {
        wind -= dt;
        self.charge = 1 - wind / 0.95;
        if (wind > 0) return;
        self.charge = 0;
        wait = 2.6 * w.pressure.pace;
        if (volley++ % 2) {
          for (const side of [-1, 1]) {
            const m = w.spawn(MISSILE, self.side, spot.set(side * 12, 4, -2).applyQuaternion(self.facing).add(self.at));
            m.velocity.set(side * 70, 40, 0).applyQuaternion(self.facing);
          }
          w.events.push({ type: 'shot', body: self, what: 'missile' });
        } else {
          for (let i = 0; i < 8; i++) {
            const a = (i / 8) * Math.PI * 2;
            fire(w, self, prey, 'orb', 0.8, new Vector3(Math.cos(a) * 0.17, Math.sin(a) * 0.17, 0).applyQuaternion(self.facing));
          }
          w.events.push({ type: 'shot', body: self, what: 'orb' });
        }
        return;
      }
      wait -= dt;
      if (wait <= 0 && d < 380 && w.takeTurn(self, 2)) wind = 0.95;
    };
  },
};

/** Keeps far away and draws a line on you. When the line stops moving, move. */
export const FOWLER: Kind = {
  name: 'fowler', hp: 90, radius: 6.5, score: 300, speed: 72, solid: true,
  mind(self, w) {
    const post = newStation(new Vector3(), 300, 400, 0.8);
    const end = new Vector3();
    let [wait, line, move] = [rand(1, 3), 0, rand(5, 8)];
    return (dt) => {
      const prey = w.enemyOf(self);
      if (!prey) return;
      gap.subVectors(prey.at, self.at);
      if (line > 0) {
        line -= dt;
        self.velocity.multiplyScalar(Math.exp(-dt * 4));
        self.charge = 1 - line / 1.6;
        // It tracks, then freezes for the last 0.4 s. That is the moment to dodge.
        if (line > 0.4) end.copy(prey.at).addScaledVector(prey.velocity, 0.28).sub(self.at).setLength(900).add(self.at);
        nose(self, dir.subVectors(end, self.at), 0.05, dt);
        if (line > 0) return w.beam(self.side, self.at, end, line > 0.4 ? 0.22 : 0.5, 0, 'aim');
        self.charge = 0;
        wait = rand(2.2, 3.6) * w.pressure.pace;
        w.beam(self.side, self.at, end, 2.2, 0, 'snipe');
        w.events.push({ type: 'shot', body: self, what: 'snipe' });
        w.lance(self, end, 2.4, 45);
        return;
      }
      if ((move -= dt) <= 0) {
        move = rand(5, 8);
        newStation(post, 300, 400, 0.8);
      }
      steer(w, self, station(prey, post, dir).sub(self.at), 0.6, dt);
      nose(self, gap, 0.3, dt);
      wait -= dt;
      if (wait <= 0 && gap.length() < 520 && w.sees(self.at, prey.at, prey) && w.takeTurn(self, 1.8)) {
        line = 1.6;
        w.events.push({ type: 'shot', body: self, what: 'aim' });
      }
    };
  },
};

/** Harmless, and the reason nothing else dies. Hides behind its flock and shields the nearest three. */
export const WARDEN: Kind = {
  name: 'warden', hp: 150, radius: 8, score: 350, speed: 66, solid: true,
  mind(self, w) {
    const post = newStation(new Vector3(), 230, 290, 0.5);
    return (dt) => {
      const prey = w.enemyOf(self);
      if (!prey) return;
      gap.subVectors(self.at, prey.at);
      steer(w, self, gap.length() < 150 ? dir.copy(gap).setLength(66) : station(prey, post, dir).sub(self.at), 0.6, dt);
      self.facing.multiply(turned.setFromAxisAngle(Y, dt * 0.9));
      const flock = w.bodies.filter((b) => b.side === self.side && b.hp > 0 && b.kind.speed && b.kind !== WARDEN && !b.armed && b.at.distanceTo(self.at) < 170);
      flock.sort((a, b) => a.at.distanceToSquared(self.at) - b.at.distanceToSquared(self.at));
      for (const b of flock.slice(0, 3)) {
        b.warded = true;
        w.beam(self.side, self.at, b.at, 0.4, 0, 'ward');
      }
    };
  },
};

/** A lantern moored to the wreckage. Aimed pairs of bolts, and it cannot follow you. */
export const TURRET: Kind = {
  name: 'turret', hp: 110, radius: 6, score: 200, solid: true,
  mind(self, w) {
    let [wait, wind, shots, next] = [rand(0.5, 2.5), 0, 0, 0];
    return (dt) => {
      const prey = w.enemyOf(self);
      if (!prey) return;
      gap.subVectors(prey.at, self.at);
      nose(self, gap, 0.25, dt);
      if (shots > 0) {
        wind -= dt;
        self.charge = Math.min(1, 1 - wind / 0.6);
        if (wind > 0 || (next -= dt) > 0) return;
        fire(w, self, prey, 'bolt', 1.1 - (shots - 1) * 0.33);
        w.events.push({ type: 'shot', body: self, what: 'bolt' });
        next += 0.16;
        if (--shots === 0) [self.charge, wait] = [0, 2.1 * w.pressure.pace];
        return;
      }
      wait -= dt;
      if (wait <= 0 && gap.length() < 380 && w.sees(self.at, prey.at, prey) && w.takeTurn(self, 1.2)) [shots, wind, next] = [4, 0.55, 0];
    };
  },
};

/** A gin trap. Sleeps until you come close, blinks, lunges. Shoot it early or throw it at someone. */
export const SNARE: Kind = {
  name: 'snare', hp: 8, radius: 3.6, score: 25, loose: true, solid: true, speed: 0,
  burst: { cause: 'chain', radius: 36, damage: 48, push: 60, stun: 0.8, lasts: 0 },
  mind(self, w) {
    let lit = 0;
    self.spin = rand(-0.4, 0.4);
    return (dt) => {
      const prey = w.enemyOf(self);
      if (!prey) return;
      gap.subVectors(prey.at, self.at);
      if (lit === 0) {
        if (gap.length() > 50) return;
        w.events.push({ type: 'shot', body: self, what: 'arm' });
      }
      lit += dt;
      self.charge = Math.min(1, lit / 0.55);
      if (lit < 0.55) return;
      self.armed = true;
      self.velocity.lerp(gap.setLength(92), 1 - Math.exp(-dt * 3.5));
      if (lit > 1.9) w.kill(self, 'foe');
    };
  },
};

/** Turns spokes of light like a mill. Break it, or time the gap. */
export const lantern = (spokes: number, reach: number, rate: number, hp = 340): Kind => ({
  name: 'lantern', hp, radius: 12, score: 500, solid: true,
  mind(self, w) {
    let a = rand(0, 6.28);
    self.facing.setFromAxisAngle(X, rand(-0.5, 0.5)).multiply(turned.setFromAxisAngle(Y, rand(0, 6.28)));
    return (dt) => {
      a += rate * dt;
      for (let i = 0; i < spokes; i++) {
        const b = a + (i / spokes) * Math.PI * 2;
        w.beam('them', self.at, spot.set(Math.cos(b), Math.sin(b), 0).applyQuaternion(self.facing).multiplyScalar(reach).add(self.at), 1.6, 130, 'fence');
      }
    };
  },
});

/** Our wingman: keeps to the ship's side and picks off whatever is nearest. */
export const FLEDGLING: Kind = {
  name: 'fledgling', hp: 60, radius: 2.5, speed: 260,
  mind(self, w) {
    const side = w.bodies.filter((b) => b.kind.name === 'fledgling').length % 2 ? -1 : 1;
    let [age, next] = [0, 0];
    return (dt) => {
      age += dt;
      if (age > 30) return void (self.hp = 0);
      const { ship } = w;
      const post = spot.copy(ship.body.at).addScaledVector(ship.right, side * 15).addScaledVector(ship.up, 4 + Math.sin(age * 2) * 1.5).addScaledVector(ship.forward, 24);
      self.velocity.copy(post.sub(self.at)).multiplyScalar(6).clampLength(0, 420);
      const foe = w.enemyOf(self);
      const near = foe && foe.at.distanceTo(self.at) < 330;
      nose(self, near ? dir.subVectors(foe.at, self.at) : ship.forward, 0.12, dt);
      next -= dt;
      if (!near || next > 0) return;
      next = Math.max(next, -dt) + 0.17;
      intercept(self.at, foe.at, foe.velocity, 560, aim).sub(self.at);
      w.shoot(self, self.at, aim, 560, 7, 0.8, 'wing', 0.8);
      w.events.push({ type: 'shot', body: self, what: 'bolt' });
    };
  },
};

// Things in the way.

export const HALO = 95;
/** A giant ring that turns slowly. Fly through it, hide behind it, or hit it. */
export const HALO_RING: Kind = {
  name: 'halo', hp: Infinity, radius: 7, solid: true,
  spine(self, p, out) {
    out.subVectors(p, self.at).applyQuaternion(turned.copy(self.facing).invert());
    const r = Math.hypot(out.x, out.y) || 1;
    return out.set((out.x / r) * HALO, (out.y / r) * HALO, 0).applyQuaternion(self.facing).add(self.at);
  },
  mind(self) {
    const rate = rand(0.05, 0.12) * (Math.random() < 0.5 ? -1 : 1);
    return (dt) => void self.facing.multiply(turned.setFromAxisAngle(X, rate * dt));
  },
};

export const WRECK_LENGTH = 40;
/** A dead ship. Solid along its whole keel. */
export const WRECK: Kind = {
  name: 'wreck', hp: Infinity, radius: 13, solid: true,
  spine(self, p, out) {
    keel.set(0, 0, -1).applyQuaternion(self.facing);
    const t = clamp(reach.subVectors(p, self.at).dot(keel), -WRECK_LENGTH, WRECK_LENGTH);
    return out.copy(self.at).addScaledVector(keel, t);
  },
};
