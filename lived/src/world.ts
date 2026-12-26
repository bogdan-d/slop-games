// The state of everything. Drawing reads it, the game and the tape write it.
import type { Creature } from './creature.ts'
import { newCreature } from './creature.ts'
import type { Person } from './crew.ts'
import type { Item } from './draw/items.ts'
import type { Box, GapId } from './ship.ts'
import { gapIds } from './ship.ts'

/**
 * Something the creature can put right. `t` is how broken it is: 1 as found, 0 whole.
 * In human time the same number simply runs the other way.
 */
export type Thing = {
  kind: 'drop' | 'smash' | 'tip' | 'scratch' | 'flower' | 'blanket' | 'coupling'
  item?: Item
  /** Where it belongs. For drops, where it lies. */
  x: number
  y: number
  /** Where it ended up when it broke. */
  fx: number
  fy: number
  angle: number
  seed: number
  t: number
  /** Set once it has started mending. */
  going: boolean
  /** Not yet reachable: skipped by the creature's touch. */
  locked: boolean
  /** For drops in the air: how fast they fly, so that they land on their note. */
  pace: number
}

export type Flare = {
  /** Where it stuck: a spot on a wall, or on the creature's spine. */
  at: { x: number; y: number } | { node: number }
  /** 0 still stuck, 1 back in the gun. */
  home: number
  /** How brightly it burns right now. */
  heat: number
}

type Ring = { x: number; y: number; age: number }

export const world = {
  /** Ship's clock in human seconds. Everything ambient is a function of this. */
  clock: 0,
  /** Our own time, for breathing and blinking. Always forwards. */
  time: 0,
  chapter: 0,
  creature: newCreature(200, 440, 1) as Creature,
  creatureShown: true,
  people: [] as Person[],
  things: [] as Thing[],
  flares: [] as Flare[],
  /** Muzzle of the flare gun, where flares go home to. */
  gun: { x: 0, y: 0 },
  /** The line a flare is about to fly along. */
  aimLine: null as { x0: number; y0: number; x1: number; y1: number; warn: number } | null,
  /** 1 open or torn, 0 shut or whole. */
  gaps: Object.fromEntries(gapIds.map(id => [id, 0])) as Record<GapId, number>,
  /** Main lights. */
  power: 0,
  /** Fire in the burner. */
  fire: 0,
  lever: 0,
  /** Places the creature can hide, and whether it is hidden. */
  covers: [] as Box[],
  hidden: false,
  /** Rings of sound from the creature's hum, and how much of the dark they have drawn so far. */
  rings: [] as Ring[],
  heard: 0,
  /** Set when somebody sees what they cannot have seen. */
  crack: null as { x: number; y: number; age: number } | null,
  /** Dancing in the mess: table against the wall. */
  party: 0,
  /** The shell the creature came from: -1 absent, 0 lying open, 1 shut. */
  pearl: 0,
  pearlAt: { x: 3080, y: 449 },
  /** How far the mother's arms have folded round it. */
  embrace: 0,
  extractor: 0,
}
export type World = typeof world
