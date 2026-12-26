import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { clamp, intercept } from '../core/math.ts';
import { build, leaveBy, SECTORS } from './sectors.ts';
import { enterWarp, warpProgress } from './warp.ts';
import { type Controls, World } from './world.ts';

const STEP = 1 / 60;

/** Repeatable luck, so a failure can be run again. */
function seed(n: number): void {
  let s = n * 7919 + 1;
  Math.random = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Points at whatever matters most, holds the trigger, throws what it can, and flies straight at treasure. */
class Pilot implements Controls {
  readonly look = { x: 0, y: 0 };
  readonly move = { x: 0, y: 0 };
  private readonly held = new Set<string>();
  private readonly fresh = new Set<string>();
  private wait = 0;
  isHeld(action: string): boolean {
    return this.held.has(action);
  }
  pressed(action: string): boolean {
    return this.fresh.has(action);
  }

  fly(w: World, target: Vector3, run: boolean): number {
    const { ship } = w;
    const to = target.clone().sub(ship.body.at);
    const [yaw, pitch] = [Math.atan2(-to.x, -to.z), Math.asin(clamp(to.y / (to.length() || 1), -1, 1))];
    this.look.x = -clamp(Math.atan2(Math.sin(yaw - ship.yaw), Math.cos(yaw - ship.yaw)) * 0.2, -0.05, 0.05);
    this.look.y = clamp((pitch - ship.pitch) * 0.2, -0.05, 0.05);
    this.move.y = run ? 1 : to.length() > 200 ? 1 : to.length() < 90 ? -1 : 0;
    return to.angleTo(ship.forward);
  }

  think(w: World): void {
    const { ship } = w;
    this.held.clear();
    this.fresh.clear();
    const near = w.bodies.filter((b) => b.side === 'them' && b.hp > 0 && !b.warded && b.at.distanceTo(ship.body.at) < 480);
    near.sort((a, b) => a.at.distanceTo(ship.body.at) - b.at.distanceTo(ship.body.at));
    const prize = w.marker && w.marker.side === 'none' ? w.marker : null;
    const foe = prize && (near[0]?.at.distanceTo(ship.body.at) ?? Infinity) > 140 ? null : near[0];
    const target = foe ?? prize ?? w.marker;
    if (!target) return;
    const off = this.fly(w, foe ? intercept(ship.body.at, foe.at, foe.velocity, 640, new Vector3()) : target.at, !!target.kind.take);
    // Drifting sideways also gets it round the rocks it flies into.
    this.move.x = Math.sin(w.time * 0.9) * (target.kind.take ? 0.35 : 1);
    if (off < 0.15 && !target.kind.proof) this.held.add('fire');
    if ((this.wait -= STEP) > 0) return;
    if (ship.held ? off < 0.2 : ship.grabbable) {
      this.fresh.add('talon');
      this.wait = 0.8;
    }
  }
}

for (const [index, sector] of SECTORS.entries()) {
  test(`${sector.number} ${sector.line} can be finished`, () => {
    for (const run of [1, 2]) {
      seed(index * 10 + run);
      const w = new World('normal');
      w.level = index;
      build(w, sector);
      w.ship.settle(new Vector3(), 0);
      const pilot = new Pilot();
      let left = false;
      for (const goal of [...sector.goals, leaveBy(() => (left = true))]) {
        w.begin(goal);
        let seconds = 0;
        for (; w.goal && !left; seconds += STEP) {
          assert.ok(seconds < 400, `stuck at "${goal.text}" with ${w.marksLeft()} left`);
          pilot.think(w);
          w.step(STEP, pilot);
          // This is about whether there is a way through, not about skill.
          w.ship.feathers = 5;
          assert.ok(Number.isFinite(w.ship.body.at.lengthSq()), 'the ship is somewhere');
        }
      }
      assert.ok(left, 'found the way out');
    }
  });
}

test('a warp run carries the ship to its end without costing a feather', () => {
  seed(5);
  const w = new World('normal');
  enterWarp(w, 0.8);
  const pilot = new Pilot();
  let seconds = 0;
  for (; warpProgress(w) < 1; seconds += STEP) {
    const { tunnel, s } = w.warp!;
    const ahead = new Vector3();
    tunnel.place(s + 60, 0, 0, ahead, w.ship.body.facing.clone());
    pilot.fly(w, ahead, true);
    w.step(STEP, pilot);
    assert.ok(seconds < 40, `only ${Math.round(warpProgress(w) * 100)}% through after 40 s`);
  }
  assert.equal(w.ship.feathers, 5);
});
