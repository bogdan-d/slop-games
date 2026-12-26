import { Tunnel } from '../art/tunnel.ts';
import { goodLine, layGates, onLine } from './gates.ts';
import { SNARE } from './keepers.ts';
import { SHARD } from './things.ts';
import type { World } from './world.ts';

const LENGTH = 5200;

/** Puts the ship at the mouth of a new tunnel. `level` 0 to 1 sets speed and spite. */
export function enterWarp(w: World, level: number): void {
  const tunnel = new Tunnel(LENGTH);
  const speed = 185 + level * 60;
  const gates = layGates(LENGTH, level);
  const line = goodLine(gates, speed);
  w.warp = { tunnel, speed, s: 30, gates: gates.map((g) => ({ ...g, hp: g.kind === 'pane' ? 48 : 1, passed: false })) };

  const { ship } = w;
  const { yaw, pitch } = tunnel.heading(30);
  tunnel.place(30, 0, 0, ship.body.at, ship.body.facing);
  ship.settle(ship.body.at, yaw, pitch);
  ship.body.velocity.copy(ship.forward).multiplyScalar(speed);

  const at = ship.body.at.clone();
  const heading = ship.body.facing.clone();
  // A trail of treasure marks the comfortable way through.
  for (let s = 260; s < LENGTH - 150; s += 24) {
    const { x, y } = onLine(line, s);
    if (gates.some((g) => Math.abs(g.s - s) < 14)) continue;
    tunnel.place(s, x, y, at, heading);
    w.spawn(SHARD, 'none', at);
  }
  // A few traps float well off that trail.
  for (let i = 0; i < 2 + level * 8; i++) {
    const s = 900 + (i / (2 + level * 8)) * (LENGTH - 1500);
    const { x, y } = onLine(line, s);
    const away = Math.atan2(-y, -x || 1) + (Math.random() - 0.5);
    tunnel.place(s, Math.cos(away) * 22, Math.sin(away) * 22, at, heading);
    w.spawn(SNARE, 'them', at);
  }
}

/** 0 at the mouth, 1 at the end. */
export const warpProgress = (w: World): number => (w.warp ? w.warp.s / (LENGTH - 60) : 0);
