import { Quaternion, Vector3 } from 'three';
import { intercept, onSphere, rand } from '../core/math.ts';
import { MITE, nose, steer } from './keepers.ts';
import { MISSILE, ROCK, tossBlast } from './things.ts';
import type { Body, Kind } from './types.ts';
import type { World } from './world.ts';

const [gap, dir, spot, aim, off] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const turn = new Quaternion();
const Z = new Vector3(0, 0, 1);

const ORB = 112;
const orb = (w: World, self: Body, along: Vector3): void => w.shoot(self, spot.copy(self.at).addScaledVector(along, self.radius * 0.8), along, ORB, 18, 3, 'foe', 8);

/** A ring of orbs around where the ship is heading, so there is always a gap, and a change of course finds it. */
function orbRing(w: World, self: Body, count: number, angle: number, twist = 0): void {
  const { body } = w.ship;
  intercept(self.at, body.at, body.velocity, ORB, gap).lerp(body.at, 0.25).sub(self.at).normalize();
  dir.crossVectors(gap, Math.abs(gap.y) > 0.9 ? Z : off.set(0, 1, 0)).normalize();
  for (let i = 0; i < count; i++) {
    const side = dir.clone().applyAxisAngle(gap, twist + (i / count) * Math.PI * 2);
    orb(w, self, side.multiplyScalar(Math.sin(angle)).addScaledVector(gap, Math.cos(angle)));
  }
  w.events.push({ type: 'shot', body: self, what: 'orb' });
}

// Four for birth.

/** It only wants to hatch. Breaking it throws out shell worth throwing back. */
export const EGG: Kind = {
  name: 'egg', hp: 2400, radius: 44, score: 1500, solid: true,
  burst: { cause: 'foe', radius: 120, damage: 20, push: 130, stun: 0, lasts: 0 },
  mind(self, w) {
    let [clock, brood] = [2, 5];
    return (dt) => {
      self.facing.multiply(turn.setFromAxisAngle(off.set(0, 1, 0), dt * 0.12));
      self.charge = 1 - self.hp / self.maxHp;
      if ((clock -= dt) <= 0) {
        clock = (2.2 - self.charge) * w.pressure.pace;
        // One ring where you are, one around it.
        orbRing(w, self, 5, 0.05, rand(0, 1));
        orbRing(w, self, 9, 0.17 + self.charge * 0.1, rand(0, 1));
      }
      if ((brood -= dt) <= 0) {
        brood = 9;
        const around = w.bodies.filter((b) => b.kind === MITE).length;
        for (let i = around; i < 5; i++) w.spawn(MITE, 'them', onSphere(dir, self.radius + 6).add(self.at)).velocity.copy(dir).sub(self.at).setLength(90);
      }
    };
  },
};

/** What the bar at the top calls them. */
export const BOSSES: Partial<Record<Kind['name'], string>> = { egg: 'The egg', serpent: 'The hatchling', mask: 'The devil', horn: 'The devil', self: 'His own self' };

const COILS = 14;
const SPACING = 17;

/** One link of the hatchling. Whichever link is first is the head, so it can be bitten in half and still come at you. */
const COIL: Kind = {
  name: 'serpent', hp: 380, radius: 9.5, score: 250, solid: true, speed: 175,
  mind(self, w) {
    const post = new Vector3();
    let [clock, spit, lunge] = [0, 2, 4.5];
    return (dt) => {
      const links = w.marks.filter((b) => b.kind === COIL && b.hp > 0);
      const place = links.indexOf(self);
      const { body } = w.ship;
      if (place > 0) {
        // Follow the link in front at a fixed distance: that alone makes it swim.
        const lead = links[place - 1]!;
        gap.subVectors(lead.at, self.at);
        const d = gap.length() || 1;
        // A link that was stunned has some catching up to do. It hurries, but it does not jump.
        self.velocity.copy(gap).multiplyScalar((d - SPACING) / d / Math.max(dt, 1 / 240)).clampLength(0, 420);
        self.charge = lead.charge * 0.92;
        return nose(self, gap, 0.05, dt);
      }
      clock += dt;
      gap.subVectors(body.at, self.at);
      lunge -= dt;
      if (lunge < 0) {
        // A long breath, a roar, then straight through where you are.
        self.charge = Math.min(1, -lunge / 0.9);
        if (lunge > -0.9) self.velocity.multiplyScalar(Math.exp(-dt * 3));
        else self.velocity.lerp(gap.addScaledVector(body.velocity, 0.4).setLength(175), 1 - Math.exp(-dt * 1.9));
        if (lunge < -2.6) [lunge, self.charge] = [rand(3.5, 6) * w.pressure.pace, 0];
      } else {
        if (lunge < dt) w.events.push({ type: 'cue', name: 'roar', at: self.at.clone() });
        post.set(Math.cos(clock * 0.7) * 150, Math.sin(clock * 0.9) * 85, -60 + Math.sin(clock * 0.7) * 150).applyQuaternion(body.facing).add(body.at);
        steer(w, self, post.sub(self.at).setLength(100), 0.5, dt);
        if ((spit -= dt) <= 0) {
          spit = 1.7 * w.pressure.pace;
          orbRing(w, self, 3, 0.03, clock);
          orbRing(w, self, 7, 0.13, clock);
        }
      }
      nose(self, self.velocity, 0.12, dt);
    };
  },
};

export function hatch(w: World, at: Vector3): Body[] {
  const first = w.ship.body.at.clone().sub(at).normalize();
  return Array.from({ length: COILS }, (_, i) => {
    const link = w.spawn(COIL, 'them', at.clone().addScaledVector(first, -i * 5));
    link.velocity.copy(first).multiplyScalar(60);
    return link;
  });
}

// Seven for the devil.

const HORN: Kind = {
  name: 'horn', hp: 1050, radius: 17, score: 1000, solid: true,
  mind(self, w) {
    const side = w.bodies.some((b) => b.kind.name === 'horn') ? 1 : -1;
    return () => {
      const mask = w.bodies.find((b) => b.kind === MASK && b.hp > 0);
      if (!mask) return w.kill(self, 'crash');
      self.at.copy(off.set(side * 34, 27, 0).applyQuaternion(mask.facing).add(mask.at));
      self.facing.copy(mask.facing);
      self.charge = mask.charge;
      mask.warded = true;
    };
  },
};

/** The devil's face. His horns shield him: break them first. */
const MASK: Kind = {
  name: 'mask', hp: 3700, radius: 34, score: 4000, solid: true, speed: 60,
  mind(self, w) {
    let [mode, clock, tick, spin] = [0, 2.5, 0, 0];
    const post = new Vector3(0, 10, -170);
    return (dt) => {
      const { body } = w.ship;
      gap.subVectors(body.at, self.at);
      steer(w, self, dir.copy(post).applyQuaternion(body.facing).add(body.at).sub(self.at).multiplyScalar(0.6), 1.2, dt);
      nose(self, gap, 0.5, dt);
      clock -= dt;
      tick -= dt;
      const rage = 1.6 - self.hp / self.maxHp;
      if (mode === 0) {
        self.charge = Math.max(0, 1 - clock);
        if (clock > 0) return;
        mode = 1 + Math.floor(Math.random() * 3);
        clock = mode === 3 ? 1 : 4.6;
        spin = rand(0, 6);
        post.set(rand(-90, 90), rand(-20, 50), -rand(140, 190));
        w.events.push({ type: 'cue', name: 'roar', at: self.at.clone() });
        return;
      }
      if (mode === 1 && tick <= 0) {
        // A turning spiral of orbs.
        tick = 0.2 / rage;
        spin += 0.42;
        orbRing(w, self, 4, 0.02 + 0.24 * Math.abs(Math.sin(spin * 0.35)), spin);
      } else if (mode === 2) {
        // A cage of four beams that breathes in and out around you, and something to dodge inside it.
        // It shows itself for a second before it burns.
        spin += dt * 0.6 * rage;
        const burning = clock < 3.5;
        const wide = 0.1 + 0.26 * Math.abs(Math.cos((3.5 - clock) * 1.35));
        if (burning && tick <= 0) {
          tick = 0.85 / rage;
          orbRing(w, self, 3, 0.03, spin);
        }
        for (let i = 0; i < 4; i++) {
          const a = spin + (i * Math.PI) / 2;
          spot.set(Math.cos(a) * wide, Math.sin(a) * wide, -1).applyQuaternion(self.facing).normalize().multiplyScalar(620).add(self.at);
          w.beam('them', self.at, spot, burning ? 3 : 0.3, burning ? 130 : 0, burning ? 'fence' : 'aim', 'mask');
        }
      } else if (mode === 3 && clock < 0.1) {
        for (let i = w.bodies.filter((b) => b.kind === MITE).length; i < 7; i++) w.spawn(MITE, 'them', onSphere(dir, 40).add(self.at));
      }
      if (clock <= 0) [mode, clock, self.charge] = [0, 1.2 / rage, 0];
    };
  },
};

export function devil(w: World, at: Vector3): Body[] {
  const mask = w.spawn(MASK, 'them', at);
  return [mask, w.spawn(HORN, 'them', at), w.spawn(HORN, 'them', at)];
}

/**
 * His own self: your ship, turned against you. He strafes, launches flocks, kicks out of your sights,
 * and picks up rocks to throw at you.
 */
export const SELF: Kind = {
  name: 'self', hp: 5000, radius: 16, score: 10000, solid: true, speed: 128,
  mind(self, w) {
    const post = new Vector3(60, 20, -150);
    let [move, act, wind, shots, next, dodge, side] = [2, 2, 0, 0, 0, 1, 1];
    let plan: 'pulse' | 'flock' | 'toss' = 'pulse';
    let rock: Body | null = null;
    return (dt) => {
      const { ship } = w;
      const prey = ship.body;
      gap.subVectors(prey.at, self.at);
      const d = gap.length();
      const rage = 1.5 - self.hp / self.maxHp;

      if ((dodge -= dt * rage) <= 0 && dir.copy(gap).negate().angleTo(ship.forward) < 0.09) {
        dodge = 1.7;
        self.velocity.addScaledVector(off.crossVectors(gap, onSphere(dir)).normalize(), 330);
        w.events.push({ type: 'cue', name: 'kick', at: self.at.clone() });
      }
      if ((move -= dt) <= 0) {
        move = rand(1.8, 3.4);
        post.set(rand(-120, 120), rand(-50, 70), -rand(90, 180));
      }
      steer(w, self, off.copy(post).applyQuaternion(prey.facing).add(prey.at).sub(self.at).multiplyScalar(1.6), 0.45, dt);
      nose(self, gap, 0.1, dt);

      if (rock) {
        // Gone, or snatched out of his claws.
        if (rock.hp <= 0 || rock.side !== 'none') rock = null;
        else {
          rock.at.lerp(spot.set(0, -10, -24 - rock.radius).applyQuaternion(self.facing).add(self.at), 1 - Math.exp(-dt * 8));
          rock.velocity.set(0, 0, 0);
          w.beam('them', self.at, rock.at, 0.35, 0, 'tether');
        }
      }
      if (wind > 0) {
        wind -= dt;
        self.charge = Math.min(1, self.charge + dt * 2);
        if (wind > 0) return;
        self.charge = 0;
        if (plan === 'flock') {
          for (let i = 0; i < 5; i++) {
            const m = w.spawn(MISSILE, 'them', self.at);
            m.velocity.copy(gap).setLength(50).add(onSphere(dir, 70));
          }
          w.events.push({ type: 'shot', body: self, what: 'missile' });
        } else if (plan === 'toss' && rock) {
          intercept(rock.at, prey.at, prey.velocity, 190, aim).sub(rock.at).setLength(190);
          rock.velocity.copy(aim);
          rock.side = 'them';
          rock.armed = true;
          rock.burst = { ...tossBlast(rock, 1), damage: 42, cause: 'foe' };
          w.events.push({ type: 'throw', body: rock });
          rock = null;
        } else [shots, next] = [12, 0];
      }
      if (shots > 0 && (next -= dt) <= 0) {
        next += 0.085;
        shots--;
        side = -side;
        // Like the shrikes, he sweeps from where you are to where you will be.
        intercept(self.at, prey.at, prey.velocity, 210, aim).lerp(prey.at, 0.9 - (shots % 6) * 0.18).add(onSphere(dir, 2)).sub(self.at);
        w.shoot(self, spot.set(side * 6, 0, -12).applyQuaternion(self.facing).add(self.at), aim, 210, 11, 1.3, 'foe', 4);
        w.events.push({ type: 'shot', body: self, what: 'bolt' });
      }
      if (shots === 0 && (act -= dt * rage) <= 0 && d < 420) {
        act = 1.2 * w.pressure.pace;
        plan = (['pulse', 'flock', 'toss', 'pulse', 'toss'] as const)[Math.floor(Math.random() * 5)]!;
        wind = 0.7;
        if (plan === 'toss') {
          rock = w.bodies.reduce<Body | null>((best, b) => (b.kind === ROCK && b.side === 'none' && b.hp > 0 && b.radius < 9 && (!best || b.at.distanceTo(self.at) < best.at.distanceTo(self.at)) ? b : best), null);
          if (rock) {
            wind = 1.1;
            w.events.push({ type: 'grab', body: rock });
          } else plan = 'pulse';
        }
      }
    };
  },
};
