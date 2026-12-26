import { Vector3 } from 'three';
import { onSphere, pick, rand } from '../core/math.ts';
import { TIMED } from './boons.ts';
import { FLEDGLING } from './keepers.ts';
import type { Blast, Body, Boon, Kind } from './types.ts';
import type { World } from './world.ts';

// Loose things: whatever the Talon can take.

export const ROCK: Kind = { name: 'rock', hp: 1.1, radius: 6, loose: true, solid: true };
/** Crystal and magma: goes off when broken and lights its neighbours. */
export const VOLATILE: Kind = { ...ROCK, hp: 0.4, burst: { cause: 'chain', radius: 46, damage: 90, push: 45, stun: 0.6, lasts: 0 } };

/** Big rocks leave smaller ones. */
export function rockPieces(w: World, rock: Body): void {
  if (rock.radius < 7) return;
  for (let i = 0; i < (rock.radius > 24 ? 5 : 3); i++) {
    const away = onSphere(new Vector3());
    const piece = w.spawn(rock.kind, 'none', rock.at.clone().addScaledVector(away, rock.radius * 0.6), rock.radius * rand(0.3, 0.46));
    piece.velocity.copy(rock.velocity).multiplyScalar(0.5).addScaledVector(away, rand(6, 20));
    piece.spin = rand(-1.2, 1.2);
  }
}

/** What a throw does on arrival. Weight counts. */
export const tossBlast = (b: Body, strength: number): Blast => ({
  cause: 'toss', radius: (14 + b.radius * 2.6) * Math.sqrt(strength), damage: (90 + 32 * b.radius) * strength, push: 55, stun: 1.2, lasts: 0,
});

const [to, aim] = [new Vector3(), new Vector3()];

export const MISSILE: Kind = {
  name: 'missile', hp: 8, radius: 1.5, score: 20, loose: true,
  burst: { cause: 'swarm', radius: 13, damage: 40, push: 8, stun: 0, lasts: 0 },
  mind(self, w) {
    let [age, side] = [0, self.side];
    return (dt) => {
      // Caught and thrown back, it starts afresh.
      if (self.side !== side) [age, side] = [0, self.side];
      age += dt;
      const ours = side === 'us';
      if (age > (ours ? 5 : 9)) return w.kill(self, 'foe');
      const prey = self.prey && self.prey.hp > 0 && self.prey.side !== self.side ? self.prey : w.enemyOf(self);
      self.prey = prey;
      if (!prey) return;
      const speed = ours ? 340 : 105 + age * 6;
      aim.copy(prey.at).addScaledVector(prey.velocity, Math.min(0.6, prey.at.distanceTo(self.at) / speed));
      // Ours swerve out, then snap in. Theirs turn slowly enough to be dodged.
      const grip = ours ? Math.min(9, age * 14) : 1.5;
      self.velocity.lerp(to.subVectors(aim, self.at).setLength(speed), 1 - Math.exp(-dt * grip));
      self.armed = true;
    };
  },
};

/** A black hole you can hold. Thrown, it opens after a second or on contact, drags everything in, then collapses. */
export const PEARL: Kind = {
  name: 'pearl', hp: Infinity, radius: 2.5, loose: true,
  burst: { cause: 'hole', radius: 120, damage: 300, push: -330, stun: 1.5, lasts: 3.4 },
  mind(self, w) {
    let age = 0;
    return (dt) => {
      if (!self.armed) return void self.velocity.multiplyScalar(Math.exp(-dt));
      age += dt;
      // Never in your own face: it must fly a little first.
      const close = age > 0.4 && w.bodies.some((b) => b.side === 'them' && b.hp > 0 && b.at.distanceTo(self.at) < 26 + b.radius);
      if (age > 1.15 || close) w.kill(self, 'hole');
    };
  },
};

// Yours to take.

/** Drifts, then flies to the ship once it is near. Gone after a while. */
const magnet = (life: number): NonNullable<Kind['mind']> => (self, w) => {
  let age = 0;
  self.velocity.copy(onSphere(new Vector3(), 6));
  return (dt) => {
    age += dt;
    if (age > life) return void (self.hp = 0);
    to.subVectors(w.ship.body.at, self.at);
    if (to.length() < 100 * w.ship.stats.reach) self.velocity.lerp(to.setLength(230), 1 - Math.exp(-dt * 4));
  };
};
const prize = (name: Kind['name'], take: NonNullable<Kind['take']>): Kind => ({ name, hp: 1, radius: 5, loose: true, take, mind: magnet(28) });
const timed = (boon: Boon): Kind['take'] => (w) => w.ship.add(boon);

export const REPAIR = prize('repair', (w) => { w.ship.feathers = Math.min(w.ship.stats.feathers, w.ship.feathers + 1); });
export const CELL = prize('cell', (w) => { w.ship.shield = w.ship.energy = w.ship.wing = 100; });
export const OVERDRIVE = prize('overdrive', timed(TIMED.overdrive)!);
export const MIRROR = prize('mirror', timed(TIMED.mirror)!);
export const WINGMAN = prize('wingman', (w) => {
  w.spawn(FLEDGLING, 'us', w.ship.body.at.clone().addScaledVector(w.ship.up, 9));
});

export const RELIC: Kind = {
  name: 'relic', hp: 1, radius: 7, loose: true,
  take(w) { w.score += 1000; w.ship.hole = Math.min(1, w.ship.hole + 0.12); },
};
/** Round the first relics. Shots ring off it, one thrown rock breaks it, and it gives up by itself if nobody works that out. */
export const PADLOCK: Kind = {
  name: 'padlock', hp: 60, radius: 9, solid: true, proof: true, hides: RELIC,
  mind(self, w) {
    let near = 0;
    return (dt) => {
      if (self.at.distanceTo(w.ship.body.at) < 220 && (near += dt) > 40) w.kill(self, 'crash');
    };
  },
};
/** Flown through in the race. */
export const RING: Kind = {
  name: 'ring', hp: 1, radius: 24,
  take(w) { w.score += 250; w.ship.wing = 100; },
};
/** Strung out to show the way. Close is close enough. */
export const SHARD: Kind = {
  name: 'shard', hp: 1, radius: 7,
  mind: (self, w) => (dt) => {
    const d = to.subVectors(w.ship.body.at, self.at).length();
    if (d < 24) self.velocity.lerp(to.setLength(w.ship.body.velocity.length() + 60), 1 - Math.exp(-dt * 12));
  },
  take(w) { w.score += 50 * Math.floor(w.times); w.ship.hole = Math.min(1, w.ship.hole + 0.004); },
};
/** The way out. Each one offers something to steal on the way through. */
export const gateOf = (boon: Boon, leave: (w: World) => void): Kind => ({ name: 'gate', hp: 1, radius: 30, take(w) { w.ship.add(boon); leave(w); } });

/** Kills earn drops at a steady rate, so luck never starves anyone. A hurt ship is more likely to find a repair. */
export function dropFor(w: World, foe: Body): void {
  w.luck += (foe.kind.score ?? 0) / 100;
  if (w.luck < 6) return;
  w.luck -= 6;
  const hurt = w.ship.feathers < w.ship.stats.feathers;
  w.spawn(hurt && Math.random() < 0.5 ? REPAIR : pick([CELL, OVERDRIVE, MIRROR, WINGMAN]), 'none', foe.at);
}
