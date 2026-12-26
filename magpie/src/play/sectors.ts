import { Quaternion, Vector3 } from 'three';
import type { RockKind } from '../art/rocks.ts';
import type { SkyId } from '../art/sky.ts';
import { onSphere, pick, rand } from '../core/math.ts';
import { UPGRADES } from './boons.ts';
import { devil, EGG, hatch, SELF } from './bosses.ts';
import { BEATER, FOWLER, HALO_RING, lantern, MITE, SHRIKE, SNARE, TURRET, WARDEN, WRECK } from './keepers.ts';
import { gateOf, PADLOCK, RELIC, RING, ROCK, SHARD, VOLATILE } from './things.ts';
import type { Body, Goal, Kind } from './types.ts';
import { SECTOR, type World } from './world.ts';

export interface Sector {
  id: SkyId;
  number: string;
  line: string;
  rock: RockKind;
  rocks: number;
  /** What is already there before the first goal. */
  dress?(w: World): void;
  goals: Goal[];
  /** Runs all the time, for dangers that belong to the place itself. */
  weather?(w: World): (dt: number) => void;
}

const UP = new Vector3(0, 1, 0);
const X = new Vector3(1, 0, 0);

const near = new Vector3();
/** Whether nothing solid is within `room` metres of a place, the ship and the wall included. */
const isOpen = (w: World, at: Vector3, room: number): boolean =>
  at.length() <= SECTOR - room - 9 && at.distanceTo(w.ship.body.at) > room + 20 &&
  w.bodies.every((b) => b.hp <= 0 || !(b.kind.solid || b.kind.name === 'gate') || w.nearest(b, at, near).distanceTo(at) > b.radius + room);

/** Finds an open place near `wish`. */
function openSpot(w: World, wish: Vector3, room: number): Vector3 {
  const at = new Vector3();
  for (let i = 0; i < 60; i++) {
    at.copy(wish).add(onSphere(near, i * 5)).clampLength(0, SECTOR - room - 10);
    if (isOpen(w, at, room)) return at;
  }
  // Too crowded: make the room.
  for (const b of w.bodies) if (b.kind.name === 'rock' && b.at.distanceTo(at) < b.radius + room) b.hp = 0;
  return at;
}

/** A point ahead of the ship, spread around the view. */
const ahead = (w: World, distance: number, across = 0, up = 0): Vector3 => {
  const { ship } = w;
  const at = ship.body.at.clone().addScaledVector(ship.right, across).addScaledVector(ship.forward, distance);
  at.y += up;
  return at.clampLength(0, SECTOR - 60);
};

type Squad = readonly [kind: Kind, count: number];

/** A squad flashes in where the player can see it come. */
function arrive(w: World, [kind, count]: Squad, lane: number): Body[] {
  const centre = ahead(w, rand(260, 340), lane * 130 + rand(-40, 40), rand(-40, 70));
  const more = kind.score === 400 || kind.score === 350 ? Math.floor(w.loop / 2) : w.loop;
  return Array.from({ length: count + more }, () => {
    const foe = w.spawn(kind, 'them', openSpot(w, centre.clone().add(onSphere(new Vector3(), 20 + count * 5)), kind.radius + 3));
    foe.stun = rand(0.5, 0.9);
    foe.velocity.subVectors(w.ship.body.at, foe.at).setLength(50);
    foe.facing.setFromUnitVectors(new Vector3(0, 0, -1), foe.velocity.clone().normalize());
    w.events.push({ type: 'arrive', body: foe });
    return foe;
  });
}

/** Waves: the next one arrives when the last foe of this one falls. */
function clear(text: string, ...waves: Squad[][]): Goal {
  let next = 0;
  const wave = (w: World): Body[] => waves[next++]!.flatMap((squad, i, all) => arrive(w, squad, i - (all.length - 1) / 2));
  return {
    text,
    begin(w) {
      next = 0;
      return wave(w);
    },
    more: (w) => (next < waves.length ? wave(w) : null),
  };
}

/** Things to take from guarded places. */
const steal = (text: string, what: Kind, places: (w: World) => Vector3[], guards: (w: World, at: Vector3, i: number) => void): Goal => ({
  text,
  begin: (w) =>
    places(w).map((place, i) => {
      const at = openSpot(w, place, 14);
      guards(w, at, i);
      return w.spawn(what, 'none', at);
    }),
});

/** A string of gold from the ship to somewhere worth going. */
const follow = (text: string, place: (w: World) => Vector3): Goal => ({
  text,
  begin: (w) => {
    const [from, to] = [w.ship.body.at.clone(), openSpot(w, place(w), 24)];
    const side = new Vector3().crossVectors(to.clone().sub(from), UP).normalize();
    const count = Math.round(from.distanceTo(to) / 22);
    const trail = Array.from({ length: count }, (_, i) => {
      const t = (i + 1.6) / (count + 0.6);
      return w.spawn(SHARD, 'none', from.clone().lerp(to, t).addScaledVector(side, Math.sin(t * Math.PI * 2) * 26));
    });
    return trail.slice(-1);
  },
});

/** Evenly round the sector, the first one ahead of where the ship starts. */
const around = (count: number): Vector3[] =>
  Array.from({ length: count }, (_, i) => {
    const a = ((i + 0.08) / count) * Math.PI * 2;
    return new Vector3(-Math.sin(a) * 320, Math.sin(i * 2.3) * 60, -Math.cos(a) * 320);
  });
const breakAll = (text: string, count: number, make: () => Kind, guards: (w: World, at: Vector3) => void): Goal => ({
  text,
  begin: (w) =>
    around(count).map((place) => {
      const at = openSpot(w, place, 40);
      guards(w, at);
      return w.spawn(make(), 'them', at);
    }),
});

/** Rings along a winding course that starts in front of the ship. */
const race = (text: string, count: number): Goal => ({
  text,
  begin: (w) => {
    let yaw = w.ship.yaw;
    let bend = rand(-0.4, 0.4);
    const at = w.ship.body.at.clone();
    return Array.from({ length: count }, (_, i) => {
      bend = Math.max(-0.5, Math.min(0.5, bend + rand(-0.25, 0.25)));
      yaw += i < 1 ? 0 : bend;
      const next = at.clone().add(new Vector3(-Math.sin(yaw), Math.sin(i * 0.9) * 0.35, -Math.cos(yaw)).multiplyScalar(i ? 240 : 220));
      // Turn back before the wall.
      if (next.length() > SECTOR - 150) yaw += Math.PI * 0.6;
      const spot = openSpot(w, next.clampLength(0, SECTOR - 120), 30);
      const ring = w.spawn(RING, 'none', spot);
      ring.facing.setFromUnitVectors(new Vector3(0, 0, -1), spot.clone().sub(at).normalize());
      at.copy(spot);
      return ring;
    });
  },
});

const fight = (text: string, begin: Goal['begin']): Goal => ({ text, begin });

/** The way out: three gates, each with something different to steal. Flying through one is the choice. */
export const leaveBy = (leave: (w: World) => void): Goal => ({
  text: 'Pick a gate and fly through it',
  begin: (w) => {
    const offers = (['gun', 'gadget', 'ship'] as const).map((sort) => pick(UPGRADES.filter((u) => u.sort === sort)));
    const { at } = w.ship.body;
    // Side by side, straight ahead, or as near to that as there is room for all three.
    const wish = w.ship.forward.clone().setY(w.ship.forward.y * 0.4).normalize();
    let row: Vector3[] = [];
    for (let i = 0; i < 40; i++) {
      const way = wish.clone().applyAxisAngle(UP, Math.ceil(i / 2) * (i % 2 ? 0.16 : -0.16));
      const across = new Vector3().crossVectors(way, UP).normalize();
      row = [-125, 0, 125].map((side) => at.clone().addScaledVector(way, 270).addScaledVector(across, side));
      if (row.every((spot) => isOpen(w, spot, 42))) break;
    }
    return offers.map((boon, i) => {
      const gate = w.spawn(gateOf(boon, leave), 'none', openSpot(w, row[i]!, 42));
      w.offers.set(gate.id, boon);
      gate.facing.setFromUnitVectors(new Vector3(0, 0, 1), at.clone().sub(gate.at).normalize());
      return gate;
    });
  },
});

const guardedBy = (...squads: Squad[]) => (w: World, at: Vector3): void => {
  for (const [kind, count] of squads) for (let i = 0; i < count; i++) w.spawn(kind, 'them', openSpot(w, at.clone().add(onSphere(new Vector3(), kind === SNARE ? 34 : 48)), kind.radius + 4));
};

const wrecks = (count: number, reach: number) => (w: World): void => {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 - Math.PI / 2 + 0.42;
    const wreck = w.spawn(WRECK, 'none', new Vector3(Math.cos(a) * reach, rand(-90, 90), Math.sin(a) * reach));
    wreck.facing.setFromAxisAngle(UP, rand(0, 6.28)).multiply(new Quaternion().setFromAxisAngle(X, rand(-0.6, 0.6)));
  }
};
/** Mines where the player will actually go: along the ways between the places `around` puts things. */
const minefield = (places: number, each: number) => (w: World): void => {
  const stops = around(places);
  stops.forEach((from, i) => {
    const to = stops[(i + 1) % places]!;
    for (let k = 0; k < each; k++) w.spawn(SNARE, 'them', openSpot(w, from.clone().lerp(to, (k + 0.8) / (each + 0.6)).add(onSphere(new Vector3(), rand(12, 48))), 9));
  });
};
const halos = (count: number) => (w: World): void => {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + 0.3;
    const ring = w.spawn(HALO_RING, 'none', new Vector3(Math.cos(a) * 370, rand(-60, 60), Math.sin(a) * 370));
    ring.facing.setFromAxisAngle(UP, rand(0, 3.1));
  }
};
/** Something to throw is never far from a lock. */
const ammunition = (w: World, at: Vector3): void => {
  for (let i = 0; i < 5; i++) w.spawn(ROCK, 'none', openSpot(w, at.clone().add(onSphere(new Vector3(), 36)), 7), rand(3.5, 5.5));
};
const by = (name: Body['kind']['name']) => (w: World): Vector3[] => w.bodies.filter((b) => b.kind.name === name).map((b) => b.at.clone());

/** Every so often the sun flares. It warns, then burns everything, on either side, that has no rock between it and the sun. */
const flares = (every: number, warn: number, burn: number) => (w: World): ((dt: number) => void) => {
  let left = every;
  const sun = new Vector3();
  const exposed = (b: Body): boolean => w.sees(sun.copy(w.sun).multiplyScalar(2500).add(b.at), b.at, b);
  return (dt) => {
    left -= dt;
    if (left > warn) return void (w.flare = null);
    w.flare = { left, covered: !exposed(w.ship.body) };
    if (left > 0) return;
    if (!w.flare.covered) w.hurt(w.ship.body, 62 * dt, 'foe', sun.copy(w.sun).multiplyScalar(2500).add(w.ship.body.at), 'flare');
    for (const b of w.bodies) if (b.side === 'them' && b.kind.speed && exposed(b)) w.hurt(b, 45 * dt, 'foe');
    if (left < -burn) left = every;
  };
};

export const SECTORS: Sector[] = [
  {
    id: 'sorrow', number: 'One', line: 'for sorrow', rock: 'stone', rocks: 210,
    // The first of these stands ahead and to one side of where the ship starts.
    dress: wrecks(4, 300),
    goals: [
      follow('Follow the gold', (w) => by('wreck')(w)[0]!.add(new Vector3(0, 34, 0))),
      clear('Clear the mites', [[MITE, 5]], [[MITE, 7]], [[MITE, 9]], [[MITE, 12]], [[MITE, 14]]),
      steal('Break the locks and take the treasure', PADLOCK, (w) => by('wreck')(w).slice(0, 3).map((p) => p.add(new Vector3(0, 34, 0))), (w, at, i) => {
        ammunition(w, at);
        if (i === 1) guardedBy([MITE, 8])(w, at);
        if (i === 2) guardedBy([TURRET, 2], [SHRIKE, 1])(w, at);
      }),
      clear('Clear the shrikes', [[SHRIKE, 2]], [[SHRIKE, 3]], [[SHRIKE, 2], [MITE, 8]], [[SHRIKE, 4]], [[SHRIKE, 3], [MITE, 8]], [[SHRIKE, 6]]),
    ],
  },
  {
    id: 'mirth', number: 'Two', line: 'for mirth', rock: 'crystal', rocks: 230,
    goals: [
      clear('Clear the swarm', [[MITE, 10]], [[MITE, 12], [SHRIKE, 2]], [[MITE, 14], [SHRIKE, 3]], [[SHRIKE, 5]], [[MITE, 18]]),
      race('Fly through the ten rings', 10),
      clear('Bring down the beaters', [[MITE, 9], [BEATER, 1]], [[SHRIKE, 4], [MITE, 8]], [[BEATER, 1], [SHRIKE, 3]], [[MITE, 14], [SHRIKE, 2]], [[BEATER, 2]], [[SHRIKE, 5]], [[BEATER, 2], [MITE, 12]]),
    ],
  },
  {
    id: 'funeral', number: 'Three', line: 'for a funeral', rock: 'obsidian', rocks: 190,
    dress: minefield(3, 9),
    goals: [
      breakAll('Put out the three lanterns', 3, () => lantern(3, 190, 0.45, 600), guardedBy([TURRET, 2], [SHRIKE, 2])),
      clear('Clear the fowlers', [[FOWLER, 2], [MITE, 8]], [[SHRIKE, 4], [MITE, 8]], [[FOWLER, 2], [SHRIKE, 3]], [[BEATER, 1], [MITE, 12]], [[FOWLER, 3], [MITE, 8]], [[BEATER, 1], [SHRIKE, 4]], [[FOWLER, 4], [SHRIKE, 3]]),
    ],
  },
  {
    id: 'birth', number: 'Four', line: 'for birth', rock: 'shell', rocks: 170,
    goals: [
      clear('Clear the nurses', [[MITE, 12]], [[MITE, 14], [SHRIKE, 3]], [[SHRIKE, 5]], [[MITE, 18]]),
      fight('Crack the egg', (w) => [w.spawn(EGG, 'them', openSpot(w, ahead(w, 300), 60))]),
      fight('Kill the hatchling', (w) => hatch(w, openSpot(w, w.lastFall, 40))),
    ],
  },
  {
    id: 'heaven', number: 'Five', line: 'for heaven', rock: 'ice', rocks: 190,
    dress: halos(4),
    goals: [
      steal('Steal the four halos\u2019 relics', RELIC, by('halo'), guardedBy([TURRET, 2], [SHRIKE, 3])),
      clear('Clear the wardens', [[WARDEN, 1], [SHRIKE, 4]], [[FOWLER, 2], [MITE, 12]], [[WARDEN, 1], [BEATER, 2]], [[SHRIKE, 5], [MITE, 8]], [[WARDEN, 1], [FOWLER, 3]], [[BEATER, 2], [MITE, 10]], [[SHRIKE, 4], [FOWLER, 2], [MITE, 8]], [[WARDEN, 2], [SHRIKE, 5], [MITE, 8]]),
    ],
  },
  {
    id: 'hell', number: 'Six', line: 'for hell', rock: 'magma', rocks: 240,
    weather: flares(26, 5, 1.7),
    goals: [
      clear('Clear them, and mind the flares', [[SHRIKE, 4], [MITE, 12]], [[FOWLER, 2], [SHRIKE, 5]], [[BEATER, 2], [MITE, 10]], [[SHRIKE, 4], [MITE, 10]]),
      breakAll('Break the four furnaces', 4, () => lantern(2, 170, 0.75, 420), guardedBy([SHRIKE, 2], [TURRET, 1])),
      clear('Clear everything', [[WARDEN, 1], [SHRIKE, 5], [MITE, 8]], [[BEATER, 2], [FOWLER, 2]], [[SHRIKE, 5], [MITE, 12]], [[WARDEN, 1], [BEATER, 2], [SHRIKE, 4], [FOWLER, 1], [MITE, 8]]),
    ],
  },
  {
    id: 'devil', number: 'Seven', line: 'for the devil, his own self', rock: 'glass', rocks: 200,
    goals: [
      fight('Break his horns, then his face', (w) => devil(w, openSpot(w, ahead(w, 330), 60))),
      fight('Beat him at your own game', (w) => [w.spawn(SELF, 'them', openSpot(w, w.lastFall, 20))]),
    ],
  },
];

/** Fills the space of a sector. The ship starts in the middle, looking along -Z. */
export function build(w: World, sector: Sector): void {
  w.weather = sector.weather?.(w) ?? null;
  sector.dress?.(w);
  const kind = sector.rock === 'crystal' || sector.rock === 'magma' ? VOLATILE : ROCK;
  const free = (at: Vector3, r: number): boolean =>
    at.length() > 95 + r && at.length() + r < SECTOR && w.bodies.every((b) => !b.kind.solid || b.kind === kind || w.nearest(b, at, probe).distanceTo(at) > b.radius + r + 14);
  const clumps = Array.from({ length: 11 }, () => ({ at: onSphere(new Vector3(), rand(190, SECTOR - 90)), spread: rand(60, 130) }));
  const add = (at: Vector3, r: number): void => {
    if (!free(at, r)) return;
    // Giants are plain rock even in volatile sectors: they are the cover.
    const rock = w.spawn(r > 20 ? ROCK : kind, 'none', at, r);
    rock.velocity.copy(onSphere(probe, rand(0, 2.2)));
    rock.spin = rand(-0.35, 0.35) * (8 / (r + 6));
  };
  for (const { at } of clumps) add(at, rand(26, 56));
  for (let i = 0; i < sector.rocks; i++) {
    const clump = clumps[i % clumps.length]!;
    // Most rocks keep to a clump, which leaves lanes. A few stray, so there is always something to throw.
    const at = i % 5 === 0 ? onSphere(new Vector3(), SECTOR * Math.cbrt(Math.random())) : onSphere(new Vector3(), clump.spread * rand(0.5, 1.6)).add(clump.at);
    add(at, 3 + 15 * Math.random() ** 2.6);
  }
}
const probe = new Vector3();
