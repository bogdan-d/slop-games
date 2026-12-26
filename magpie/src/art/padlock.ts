import type * as THREE from 'three';
import { box, copy, Kit, type Model, plate, rod, tube } from './kit.ts';
import { finish, glow, GOLD } from './palette.ts';

let template: THREE.Group | null = null;

/** The Keepers' answer to thieves. Gold light leaks out of the keyhole, so you know what is inside. Radius 9. */
export function buildPadlock(): Model {
  template ??= new Kit(5)
    .add(box(13, 11.5, 5.4, 1.4), finish('iron'), { at: [0, -2.4, 0] })
    .add(box(13.8, 1.5, 6, 0.4), finish('brass'), { at: [0, 1.6, 0] })
    .add(box(13.8, 1.5, 6, 0.4), finish('brass'), { at: [0, -6.4, 0] })
    .add(tube([[-4.2, 2.6, 0], [-4.4, 6.6, 0], [0, 10.4, 0], [4.4, 6.6, 0], [4.2, 2.6, 0]], 1.05, 1.05, 12, 40), finish('graphite'))
    .pair(rod([5.2, -2.4, -3.2], [5.2, -2.4, 3.2], 0.8), finish('brass'))
    .add(plate([[-2.6, -3.4], [0, -4.6], [2.6, -3.4], [2, 3.2], [-2, 3.2]], 0.7), finish('brass'), { at: [0, -2.4, -2.9], turn: [Math.PI / 2, 0, 0] })
    .add(rod([0, 0, -3.5], [0, 0, 3.5], 1, 1, 20), glow(GOLD, 5), { at: [0, -1.4, 0] })
    .add(box(0.95, 2.8, 7, 0.1), glow(GOLD, 5), { at: [0, -3, 0] })
    .build();
  return { ...copy(template), radius: 9, muzzles: [], engines: [] };
}
