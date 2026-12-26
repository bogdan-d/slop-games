// The ship is described only by its open spaces. Everything that is not open is wall.
import { clamp } from './math.ts'
import type { Vec } from './math.ts'

export type Box = { x0: number; y0: number; x1: number; y1: number }
const box = (x0: number, y0: number, x1: number, y1: number): Box => ({ x0, y0, x1, y1 })

/** Floor heights of the three decks: upper, middle, lower. People are about 100 units tall. */
export const U = 250, M = 530, L = 830

export const rooms = {
  stove: box(60, 330, 340, M),
  booth: box(364, 310, 660, M),
  aft: box(684, 310, 1080, M),
  medbay: box(1104, 310, 1560, M),
  mess: box(1584, 310, 2440, M),
  fore: box(2464, 310, 2700, M),
  seeds: box(2724, 310, 3240, M),
  bunks: box(940, 40, 1660, U),
  bridge: box(1700, 40, 2640, U),
  engine: box(380, 590, 1240, L),
  cargo: box(1264, 590, 2040, L),
  garden: box(2064, 590, 2960, L),
}
export type RoomId = keyof typeof rooms
export const roomIds = Object.keys(rooms) as RoomId[]

/**
 * Narrow gaps. `glass` ones can be seen through when closed; `flat` ones are in a floor.
 * Gaps with a `from` start torn open and heal behind the creature: it comes from the left or above (-1), or from the right or below (1).
 */
type Gap = Box & { glass?: true; flat?: true; from?: -1 | 1 }
const gap = (x0: number, y0: number, x1: number, y1: number, kind: Omit<Gap, keyof Box> = {}): Gap => ({ x0, y0, x1, y1, ...kind })
const hatch = { flat: true } as const

export const gaps = {
  // doors people use
  stoveDoor: gap(340, 384, 364, 474),
  boothDoor: gap(660, 410, 684, M),
  bulkhead: gap(868, 410, 892, M),
  medDoor: gap(1080, 410, 1104, M),
  messDoor: gap(1560, 410, 1584, M),
  foreDoor: gap(2440, 410, 2464, M),
  seedsDoor: gap(2700, 410, 2724, M),
  bridgeDoor: gap(1660, 130, 1700, U),
  aftHatchUp: gap(950, U, 1010, 310, hatch),
  aftHatchDown: gap(950, M, 1010, 590, hatch),
  foreHatchUp: gap(2550, U, 2610, 310, hatch),
  foreHatchDown: gap(2550, M, 2610, 590, hatch),
  // ways through that only the creature uses
  medWindow: gap(1080, 324, 1104, 394, { glass: true, from: -1 }),
  medFloor: gap(1150, M, 1216, 590, { flat: true, from: -1 }),
  enginePanel: gap(1240, 640, 1264, 698, { from: -1 }),
  crateIn: gap(1500, 684, 1510, 738, { from: -1 }),
  crateOut: gap(1810, 684, 1820, 738, { from: -1 }),
  galleyFloor: gap(1900, M, 1952, 590, { flat: true, from: 1 }),
  galleyGrate: gap(1796, 300, 1846, 310, { glass: true, flat: true, from: 1 }),
  damper: gap(1636, 264, 1646, 300),
  bunksGrate: gap(1500, U, 1546, 264, { glass: true, flat: true, from: 1 }),
  gardenGrate: gap(2088, 570, 2108, 590, { glass: true, flat: true, from: 1 }),
  messGrate: gap(1990, M, 2010, 552, { glass: true, flat: true, from: 1 }),
  seedsGrate: gap(2700, 374, 2724, 394, { glass: true, from: -1 }),
} satisfies Record<string, Gap>
export type GapId = keyof typeof gaps
export const gapIds = Object.keys(gaps) as GapId[]
export const gapOf = (id: GapId): Gap => gaps[id]

/** Crawlspaces between the decks. */
export const ducts: Box[] = [
  box(1500, 264, 1900, 300), // galley ceiling to bunks
  box(1990, 552, 2108, 570), // garden to mess
]

/** Containers fill the middle of the cargo hold; only the one in the middle of the stack is hollow. */
const cargoSpaces: Box[] = [
  box(1264, 590, 1500, L),
  box(1820, 590, 2040, L),
  box(1510, 676, 1810, 744),
]
export const crates: Box[] = [box(1500, 590, 1820, 668), box(1500, 752, 1820, L)]

/** Machinery that hangs in the engine room, leaving the floor free for people. */
export const machines: Box[] = [
  box(590, 646, 880, 712),
  box(1010, 590, 1070, 668),
  box(420, 690, 520, 698),
]

const bounds = box(20, 0, 3290, 870)

/** Everything not covered by an open space, as few boxes as is easy to make. */
const carve = (open: Box[]): Box[] => {
  const cuts = (pick: (b: Box) => number[]) => [...new Set([bounds, ...open].flatMap(pick))].sort((a, b) => a - b)
  const xs = cuts(b => [b.x0, b.x1]), ys = cuts(b => [b.y0, b.y1])
  const done: Box[] = []
  let above: Box[] = []
  for (let j = 0; j + 1 < ys.length; j++) {
    const row: Box[] = []
    for (let i = 0; i + 1 < xs.length; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cy = (ys[j] + ys[j + 1]) / 2
      if (open.some(b => cx > b.x0 && cx < b.x1 && cy > b.y0 && cy < b.y1)) continue
      const last = row.at(-1)
      if (last && last.x1 === xs[i]) last.x1 = xs[i + 1]
      else row.push(box(xs[i], ys[j], xs[i + 1], ys[j + 1]))
    }
    // Extend a box from the row above when it has exactly the same width.
    above = row.map(r => {
      const a = above.find(b => b.x0 === r.x0 && b.x1 === r.x1)
      if (a) { a.y1 = r.y1; return a }
      done.push(r)
      return r
    })
  }
  return done
}

/** The aft corridor is split by a bulkhead wall whose only opening is the bulkhead door. */
const partitions: Box[] = [box(868, 310, 892, 410)]

export const walls: Box[] = [
  ...carve([
    ...roomIds.filter(id => id !== 'cargo').map(id => rooms[id]),
    ...cargoSpaces, ...ducts, ...Object.values(gaps),
  ]),
  ...partitions,
]

/** Which gaps are shut right now. A shut gap is solid; a shut glass gap can still be seen through. */
export const shut: Record<GapId, boolean> = Object.fromEntries(gapIds.map(id => [id, false])) as Record<GapId, boolean>

/** Gaps that stand open but that the creature is not ready to leave by. */
const barred = new Set<GapId>()

let solids: Box[] = []
let opaque: Box[] = []
const refreshSolids = () => {
  const closed = gapIds.filter(id => shut[id])
  solids = [...walls, ...machines, ...gapIds.filter(id => shut[id] || barred.has(id)).map(id => gaps[id])]
  opaque = [...walls, ...machines, ...closed.filter(id => !gapOf(id).glass).map(id => gaps[id])]
}
refreshSolids()

export const setShut = (id: GapId, value: boolean) => {
  if (shut[id] === value) return
  shut[id] = value
  refreshSolids()
}

export const bar = (id: GapId, on: boolean) => {
  if (barred.has(id) === on) return
  if (on) barred.add(id)
  else barred.delete(id)
  refreshSolids()
}
export const isBarred = (id: GapId) => barred.has(id)

/** Pushes a circle out of the walls, in place. Returns true if it touched something. */
export const pushOut = (p: Vec, r: number): boolean => {
  let touched = false
  for (let pass = 0; pass < 3; pass++) {
    let moved = false
    for (const b of solids) {
      if (p.x < b.x0 - r || p.x > b.x1 + r || p.y < b.y0 - r || p.y > b.y1 + r) continue
      const cx = clamp(p.x, b.x0, b.x1), cy = clamp(p.y, b.y0, b.y1)
      const dx = p.x - cx, dy = p.y - cy, d = Math.hypot(dx, dy)
      if (d >= r) continue
      moved = touched = true
      if (d > 1e-6) {
        p.x += (dx / d) * (r - d)
        p.y += (dy / d) * (r - d)
      } else {
        // Centre is inside the box: leave by the nearest face.
        const out = [p.x - b.x0, b.x1 - p.x, p.y - b.y0, b.y1 - p.y]
        const k = out.indexOf(Math.min(...out))
        if (k === 0) p.x = b.x0 - r
        else if (k === 1) p.x = b.x1 + r
        else if (k === 2) p.y = b.y0 - r
        else p.y = b.y1 + r
      }
    }
    if (!moved) break
  }
  return touched
}

/** Nearest point on any wall within `reach`, or null. */
export const nearestSurface = (x: number, y: number, reach: number): Vec | null => {
  let best = reach, hit: Vec | null = null
  for (const b of solids) {
    if (x < b.x0 - best || x > b.x1 + best || y < b.y0 - best || y > b.y1 + best) continue
    const cx = clamp(x, b.x0, b.x1), cy = clamp(y, b.y0, b.y1)
    const d = Math.hypot(x - cx, y - cy)
    if (d > 1e-6 && d < best) { best = d; hit = { x: cx, y: cy } }
  }
  return hit
}

const castOn = (list: Box[], x: number, y: number, dx: number, dy: number, max: number) => {
  let best = max
  for (const b of list) {
    const tx0 = (b.x0 - x) / dx, tx1 = (b.x1 - x) / dx, ty0 = (b.y0 - y) / dy, ty1 = (b.y1 - y) / dy
    const near = Math.max(Math.min(tx0, tx1), Math.min(ty0, ty1))
    const far = Math.min(Math.max(tx0, tx1), Math.max(ty0, ty1))
    if (near <= far && far > 0 && near < best) best = Math.max(near, 0)
  }
  return best
}
const safe = (d: number) => (Math.abs(d) < 1e-9 ? 1e-9 : d)
/** Distance to the first thing a body would hit along a unit direction. */
export const castSolid = (x: number, y: number, dx: number, dy: number, max: number) => castOn(solids, x, y, safe(dx), safe(dy), max)
/** Distance to the first thing that stops light along a unit direction. */
const castLight = (x: number, y: number, dx: number, dy: number, max: number) => castOn(opaque, x, y, safe(dx), safe(dy), max)

export const canSee = (x0: number, y0: number, x1: number, y1: number) => {
  const d = Math.hypot(x1 - x0, y1 - y0)
  return d < 1 || castLight(x0, y0, (x1 - x0) / d, (y1 - y0) / d, d) >= d - 0.5
}

/** Outline of everything lit from a point: a fan of rays, optionally limited to a cone. */
export const lightFan = (x: number, y: number, r: number, angle = 0, spread = Math.PI, rays = 160): Path2D => {
  const path = new Path2D()
  const full = spread >= Math.PI
  if (!full) path.moveTo(x, y)
  for (let i = 0; i <= rays; i++) {
    const a = angle - spread + (i / rays) * spread * 2
    const dx = Math.cos(a), dy = Math.sin(a)
    // Let light sink slightly into walls so their edges catch it.
    const d = Math.min(castLight(x, y, dx, dy, r) + 5, r)
    if (i === 0 && full) path.moveTo(x + dx * d, y + dy * d)
    else path.lineTo(x + dx * d, y + dy * d)
  }
  path.closePath()
  return path
}

export const inBox = (b: Box, x: number, y: number, pad = 0) => x > b.x0 - pad && x < b.x1 + pad && y > b.y0 - pad && y < b.y1 + pad
export const roomAt = (x: number, y: number): RoomId | undefined => roomIds.find(id => inBox(rooms[id], x, y, 12))
