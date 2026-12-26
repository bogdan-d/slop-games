// Every moment of play is written down. Rewinding reads it straight back; the tape reads it the way people lived it.
import { Track } from './crew.ts'
import type { Person } from './crew.ts'
import { clamp } from './math.ts'
import { gapIds, setShut, shut } from './ship.ts'
import { world as w } from './world.ts'

export const RATE = 24
export type Frame = number[]
/** A sound, by the frame it started on in play and how long it lasted. */
export type Heard = { at: number; name: string; gain: number; rate: number; x: number; length: number }
type Mark = { name: string; at: number }

export const reel = {
  frames: [] as Frame[],
  heard: [] as Heard[],
  marks: [] as Mark[],
  /** Rewinding never goes back past this frame: the story has moved on since. */
  floor: 0,
  due: 0,
  on: false,
}

/** Throws the recording away, and starts a new one unless told not to. */
export const clearReel = (on = true) => { reel.frames = []; reel.heard = []; reel.marks = []; reel.floor = 0; reel.due = 0; reel.on = on }
export const mark = (name: string) => { reel.marks.push({ name, at: reel.frames.length }) }
export const holdHere = () => { reel.floor = reel.frames.length }

const WORLD_KEYS = ['clock', 'power', 'fire', 'lever', 'heard', 'party', 'pearl', 'embrace', 'extractor'] as const
const BODY_KEYS = ['size', 'facing', 'burn', 'stain', 'carried', 'hum', 'curl', 'low'] as const
const flag = (...on: boolean[]) => on.reduce((n, b, i) => n + (b ? 1 << i : 0), 0)

const personFlags = (p: Person) => flag(p.shown, p.broken, p.knows, p.listening, p.watching, p.loop)

const pack = (): Frame => {
  const c = w.creature, f: Frame = []
  for (const k of WORLD_KEYS) f.push(w[k])
  f.push(w.pearlAt.x, w.pearlAt.y, w.gun.x, w.gun.y, flag(w.creatureShown, w.hidden, c.grip !== null), c.grip?.x ?? 0, c.grip?.y ?? 0, c.p.x, c.p.y, c.v.x, c.v.y)
  for (const k of BODY_KEYS) f.push(c[k])
  for (const n of c.spine) f.push(n.x, n.y)
  for (const l of c.limbs) f.push(l.foot.x, l.foot.y, l.step)
  for (const p of w.people) f.push(p.track.id, p.t, personFlags(p))
  for (const t of w.things) f.push(t.t)
  for (const id of gapIds) f.push(w.gaps[id], +shut[id])
  for (const x of w.flares) f.push(x.home, x.heat)
  return f
}

export const unpack = (f: Frame) => {
  const c = w.creature
  let i = 0
  const next = () => f[i++]
  for (const k of WORLD_KEYS) w[k] = next()
  w.pearlAt = { x: next(), y: next() }
  w.gun = { x: next(), y: next() }
  const flags = next(), gx = next(), gy = next()
  w.creatureShown = (flags & 1) > 0; w.hidden = (flags & 2) > 0; c.grip = flags & 4 ? { x: gx, y: gy } : null
  c.p = { x: next(), y: next() }
  c.v = { x: next(), y: next() }
  for (const k of BODY_KEYS) c[k] = next()
  for (const n of c.spine) { n.x = next(); n.y = next() }
  for (const l of c.limbs) { l.foot = { x: next(), y: next() }; l.step = next(); l.from = { ...l.foot }; l.to = { ...l.foot } }
  for (const p of w.people) {
    p.track = Track.all[next()]
    p.t = next()
    const n = next()
    p.shown = (n & 1) > 0; p.broken = (n & 2) > 0; p.knows = (n & 4) > 0; p.listening = (n & 8) > 0; p.watching = (n & 16) > 0; p.loop = (n & 32) > 0
  }
  for (const t of w.things) { t.t = next(); t.going = t.t > 0 && t.t < 1 }
  for (const id of gapIds) { w.gaps[id] = next(); setShut(id, next() === 1) }
  for (const x of w.flares) { x.home = next(); x.heat = next() }
}

/** Adds frames at a steady rate however fast the game is drawing. */
export const record = (dt: number) => {
  reel.due += dt * RATE
  while (reel.due >= 1) { reel.due -= 1; reel.frames.push(pack()) }
}

/** Forgets everything after `length` frames. It did not happen. */
export const cutTo = (length: number) => {
  reel.frames.length = clamp(length, 0, reel.frames.length)
  reel.heard = reel.heard.filter(h => h.at < length)
  reel.marks = reel.marks.filter(m => m.at <= length)
}
