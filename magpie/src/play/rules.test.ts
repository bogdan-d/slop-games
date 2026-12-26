import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Quaternion, Vector3 } from 'three';
import type { Action } from '../core/input.ts';
import { UPGRADES } from './boons.ts';
import { build, SECTORS } from './sectors.ts';
import { PEARL } from './things.ts';
import type { Event } from './types.ts';
import { enterWarp } from './warp.ts';
import { type Controls, World } from './world.ts';

/** Hands that hold some buttons down and tap others once. */
function hands(held: Action[] = []): Controls & { tap(action: Action): void } {
  const taps = new Set<Action>();
  return { look: { x: 0, y: 0 }, move: { x: 0, y: 0 }, isHeld: (a) => held.includes(a), pressed: (a) => taps.delete(a), tap: (a) => void taps.add(a) };
}

/** Runs the world and collects what happened. */
function run(w: World, c: Controls, seconds: number, each: () => void = () => {}): Event[] {
  const seen: Event[] = [];
  for (let i = 0; i < seconds * 60; i++) {
    each();
    w.step(1 / 60, c);
    seen.push(...w.events);
  }
  return seen;
}

test('every gun breaks the glass in the tunnel', () => {
  for (const gun of [0, 1, 2, 3]) {
    const w = new World('normal');
    enterWarp(w, 0);
    const warp = w.warp!;
    warp.gates.splice(0, warp.gates.length, { ...warp.gates[0]!, kind: 'pane', s: 260, hp: 48, passed: false });
    const [glass, q] = [new Vector3(), new Quaternion()];
    const aim = (): void => {
      warp.tunnel.place(260, 0, 0, glass, q);
      glass.sub(w.ship.body.at).normalize();
      [w.ship.yaw, w.ship.pitch] = [Math.atan2(-glass.x, -glass.z), Math.asin(glass.y)];
    };
    w.ship.weapon = gun;
    const seen = run(w, hands(['fire']), 1, aim);
    assert.ok(seen.some((e) => e.type === 'cue' && e.name === 'pane'), `gun ${gun + 1}`);
  }
});

test('a stolen black hole is still a black hole with the strongest throw', () => {
  const w = new World('normal');
  for (let i = 0; i < 3; i++) w.ship.add(UPGRADES.find((u) => u.id === 'toss')!);
  w.spawn(PEARL, 'none', new Vector3(0, 0, -40));
  const c = hands();
  c.tap('talon');
  run(w, c, 0.8);
  c.tap('talon');
  const blasts = run(w, c, 3).flatMap((e) => (e.type === 'blast' ? [e.blast.cause] : []));
  assert.deepEqual([...new Set(blasts)], ['hole']);
});

test('every wave of every sector shows itself arriving, the first one too', () => {
  for (const spec of SECTORS) {
    const goal = spec.goals.find((g) => g.more);
    if (!goal) continue;
    const w = new World('normal');
    build(w, spec);
    w.ship.settle(new Vector3(), 0);
    w.begin(goal);
    assert.ok(run(w, hands(), 1 / 60).some((e) => e.type === 'arrive'), spec.id);
  }
});
