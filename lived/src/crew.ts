// People. Everything they do is a Track: a pure function of human time, written forwards.
// Playing the game means reading tracks from the end towards zero, which is why nobody needs "walk backwards" code.
import { clamp, lerp, smooth } from './math.ts'
import type { Vec } from './math.ts'
import { setShut } from './ship.ts'
import type { GapId } from './ship.ts'
import { lengthOf, sfx } from './sound.ts'
import type { SoundName } from './sound.ts'

export const names = ['VIV', 'AYA', 'MIM', 'TUT', 'OTTO', 'AVA'] as const
export type Name = (typeof names)[number]

/** Everything about a person that can be blended. Angles in degrees; limbs hang from straight down, positive is forwards. */
const REST = {
  hipX: 0, hip: 47, lean: 2, head: 0,
  armF: 6, foreF: 16, armB: -6, foreB: 8,
  legF: 4, shinF: -1, legB: -5, shinB: -4,
  lift: 0, wound: 0, pool: 0, fear: 0, shut: 0, smile: 0.2, tears: 0, sight: 1,
}
export type Shape = typeof REST
const KEYS = Object.keys(REST) as (keyof Shape)[]

const shape = (part: Partial<Shape>): Shape => ({ ...REST, ...part })
const poses = {
  stand: shape({}),
  scared: shape({ hipX: -5, hip: 44, lean: -13, head: -10, armF: 70, foreF: 128, armB: 52, foreB: 112, legF: 18, shinF: -4, legB: -14, shinB: -22, fear: 1, smile: -1 }),
  dangle: shape({ hip: 47, lean: -8, head: -22, armF: 28, foreF: 40, armB: -30, foreB: -20, legF: 14, shinF: -22, legB: -8, shinB: -40, fear: 1, smile: -1 }),
  arch: shape({ hip: 47, lean: -30, head: -58, armF: -34, foreF: -50, armB: -52, foreB: -70, legF: 20, shinF: -30, legB: -4, shinB: -52, fear: 1, smile: -1 }),
  limp: shape({ hip: 47, lean: 20, head: 48, armF: 10, foreF: 14, armB: 4, foreB: 8, legF: 6, shinF: -26, legB: -6, shinB: -36, shut: 1, smile: 0 }),
  aim: shape({ hipX: -2, hip: 45, lean: -5, head: 0, armF: 88, foreF: 92, armB: 66, foreB: 96, legF: 17, shinF: 2, legB: -18, shinB: -16, smile: -0.6, fear: 0.7 }),
  kneel: shape({ hip: 24, lean: 12, head: 22, armF: 30, foreF: 62, armB: 12, foreB: 40, legF: 82, shinF: 2, legB: 6, shinB: -84 }),
  offer: shape({ hip: 24, lean: 20, head: 14, armF: 62, foreF: 76, armB: 8, foreB: 46, legF: 84, shinF: 4, legB: 8, shinB: -84, smile: 1 }),
  sit: shape({ hip: 27, lean: 4, armF: 30, foreF: 74, armB: 24, foreB: 66, legF: 86, shinF: 4, legB: 80, shinB: -4 }),
  sleep: shape({ hip: 6, lean: -88, head: -84, armF: 78, foreF: 96, armB: 92, foreB: 90, legF: 88, shinF: 90, legB: 92, shinB: 90, shut: 1, smile: 0.3, sight: 0 }),
  wash: shape({ hip: 46, lean: 9, head: 20, armF: 34, foreF: 82, armB: 40, foreB: 88, smile: 0.7 }),
  listen: shape({ hip: 47, lean: -3, head: -26, armF: 14, foreF: 58, armB: -4, foreB: 10, smile: -0.3, fear: 0.25 }),
  work: shape({ hip: 46, lean: 8, head: 10, armF: 52, foreF: 88, armB: 42, foreB: 84 }),
  carry: shape({ hip: 47, lean: -2, head: 12, armF: 26, foreF: 86, armB: 22, foreB: 84, smile: 0.5 }),
  torch: shape({ hip: 46, lean: 4, armF: 40, foreF: 86, fear: 0.2, smile: -0.2 }),
  crouch: shape({ hip: 30, lean: 34, head: 44, armF: 46, foreF: 80, armB: 20, foreB: 50, legF: 70, shinF: -24, legB: 48, shinB: -50 }),
  toast: shape({ hip: 47, lean: -3, head: -8, armF: 122, foreF: 158, armB: -4, foreB: 14, smile: 1 }),
  clap: shape({ hip: 47, lean: 2, head: 0, armF: 48, foreF: 98, armB: 44, foreB: 94, smile: 1 }),
  weep: shape({ hip: 24, lean: 34, head: 46, armF: 38, foreF: 60, armB: 30, foreB: 66, legF: 82, shinF: 2, legB: 6, shinB: -84, tears: 1, smile: -1 }),
  // Where people end up.
  onBack: shape({ hip: 6, lean: -90, head: -96, armF: 128, foreF: 96, armB: 60, foreB: 78, legF: 104, shinF: 46, legB: 88, shinB: 92, wound: 1, pool: 1, shut: 1, smile: 0, sight: 0 }),
  onFront: shape({ hip: 6, lean: 88, head: 96, armF: 118, foreF: 150, armB: 70, foreB: 62, legF: -92, shinF: -84, legB: -76, shinB: -112, wound: 1, pool: 1, shut: 1, smile: 0, sight: 0 }),
  slumped: shape({ hip: 8, lean: -16, head: 34, armF: 16, foreF: 50, armB: -8, foreB: 24, legF: 84, shinF: 78, legB: 92, shinB: 60, wound: 1, pool: 1, shut: 1, smile: 0, sight: 0 }),
} satisfies Record<string, Shape>
export type PoseName = keyof typeof poses

type Prop = 'none' | 'torch' | 'flaregun' | 'plate' | 'lamp' | 'cake'
export type Stance = Shape & { x: number; y: number; face: number; prop: Prop; say: string; said: number }

type Segment = {
  t0: number; t1: number
  x0: number; x1: number; y0: number; y1: number
  face0: number; face1: number
  gait: 'none' | 'walk' | 'climb'
  shape: Shape; prop: Prop; blend: number
}
type Speech = { t0: number; t1: number; text: string }
/** Something that happens at one instant. `forwards` tells which way time was running when it was crossed. */
type Cue = { t: number; run: (forwards: boolean) => void }
type HoldOptions = Partial<Shape> & { x?: number; face?: 1 | -1; blend?: number }

export class Track {
  /** Every track of the current chapter, in the order they were made. Recordings refer to them by index, so make them all while setting the stage. */
  static all: Track[] = []
  readonly id = Track.all.push(this) - 1
  segments: Segment[] = []
  speeches: Speech[] = []
  cues: Cue[] = []
  noises: { t: number; name: SoundName; gain: number; rate: number }[] = []
  length = 0
  private x: number
  private y: number
  private face: number
  private prop: Prop = 'none'
  private base: Partial<Shape> = {}

  constructor(x: number, y: number, face: 1 | -1) { this.x = x; this.y = y; this.face = face }

  private push(secs: number, s: Shape, to: { x?: number; y?: number; face?: number }, gait: Segment['gait'], blend: number) {
    const { x = this.x, y = this.y, face = this.face } = to
    this.segments.push({ t0: this.length, t1: this.length + secs, x0: this.x, x1: x, y0: this.y, y1: y, face0: this.face, face1: face, gait, shape: { ...s, ...this.base }, prop: this.prop, blend })
    this.length += secs
    this.x = x; this.y = y; this.face = face
    return this
  }

  /** Changes that stay on for the rest of the track, like being frightened. */
  feel(part: Partial<Shape>) { this.base = part; return this }
  holding(prop: Prop) { this.prop = prop; return this }
  /** Stand (or do something) for a while. */
  hold(pose: PoseName, secs: number, o: HoldOptions = {}) {
    const { x, face, blend = 0.45, ...rest } = o
    return this.push(secs, { ...poses[pose], ...rest }, { ...(x === undefined ? {} : { x }), ...(face === undefined ? {} : { face }) }, 'none', blend)
  }
  turn(secs = 0.35, pose: PoseName = 'stand') { return this.push(secs, poses[pose], { face: -this.face }, 'none', 0.3) }
  walk(to: number, speed = 78, pose: PoseName = 'stand', part: Partial<Shape> = {}) {
    const way = Math.sign(to - this.x) || this.face
    if (way !== this.face) this.turn(0.35, pose)
    this.footsteps(to, speed)
    return this.push(Math.abs(to - this.x) / speed, { ...poses[pose], ...part }, { x: to }, 'walk', 0.3)
  }
  /** Walks to `to` without turning round, for backing away from something. */
  retreat(to: number, speed = 60, pose: PoseName = 'scared') {
    this.footsteps(to, speed)
    return this.push(Math.abs(to - this.x) / speed, poses[pose], { x: to }, 'walk', 0.3)
  }
  private footsteps(to: number, speed: number) {
    const secs = Math.abs(to - this.x) / speed, each = (stride(speed) * Math.PI) / speed
    for (let t = each * 0.6; t < secs; t += each) this.noises.push({ t: this.length + t, name: 'step', gain: 0.16, rate: 0.9 + (this.noises.length % 3) * 0.1 })
  }
  climb(to: number, speed = 95) { return this.push(Math.abs(to - this.y) / speed, shape({ lean: 4, head: -6 }), { y: to }, 'climb', 0.25) }
  /** Speech starts now and lasts over whatever comes next. */
  say(text: string, secs = 1 + text.length * 0.055) { this.speeches.push({ t0: this.length, t1: this.length + secs, text }); return this }
  cue(run: Cue['run']) { this.cues.push({ t: this.length, run }); return this }
  /** They open or shut something here. Run backwards, the opposite happens. */
  opens(id: GapId) { return this.sound('door', 0.4).cue(forwards => setShut(id, !forwards)) }
  shuts(id: GapId) { return this.sound('door', 0.4).cue(forwards => setShut(id, forwards)) }
  /** A sound that starts now, in human time. Running backwards it is started from its far end. */
  sound(name: SoundName, gain = 0.7, rate = 1) { this.noises.push({ t: this.length, name, gain, rate }); return this }
  passSounds(from: number, to: number) {
    for (const n of this.noises) {
      const end = n.t + lengthOf(n.name) / n.rate
      if (from <= n.t && to > n.t || from > end && to <= end || from === this.length && end > from && to < from) sfx(n.name, { x: this.at(n.t).x, gain: n.gain, rate: n.rate })
    }
  }

  at(time: number): Stance {
    const t = clamp(time, 0, this.length)
    let k = this.segments.findIndex(s => t < s.t1)
    if (k < 0) k = this.segments.length - 1
    const s = this.segments[k], before = this.segments[k - 1]
    const span = s.t1 - s.t0 || 1, u = (t - s.t0) / span
    const x = lerp(s.x0, s.x1, s.gait === 'walk' ? u : smooth(u)), y = lerp(s.y0, s.y1, s.gait === 'climb' ? u : smooth(u))
    const own = gaitShape(s, x, y)
    const into = before ? smooth((t - s.t0) / Math.min(s.blend, span)) : 1
    if (before && into < 1) {
      const from = gaitShape(before, before.x1, before.y1)
      for (const key of KEYS) own[key] = lerp(from[key], own[key], into)
    }
    const speech = this.speeches.find(p => t >= p.t0 && t < p.t1)
    return {
      ...own, x, y, prop: s.prop,
      face: lerp(s.face0, s.face1, smooth(u)),
      say: speech?.text ?? '',
      said: speech ? clamp((t - speech.t0) / Math.min(speech.t1 - speech.t0, speech.text.length * 0.045)) : 0,
    }
  }
}

/** How far someone gets in one radian of their walk. */
const stride = (speed: number) => lerp(15, 24, clamp((speed - 60) / 160))

const gaitShape = (s: Segment, x: number, y: number): Shape => {
  const out = { ...s.shape }
  if (s.gait === 'walk') {
    const speed = Math.abs(s.x1 - s.x0) / (s.t1 - s.t0 || 1)
    const phase = ((x - s.x0) * Math.sign(s.x1 - s.x0) / stride(speed)) + 0.6
    const wide = lerp(20, 40, clamp((speed - 50) / 170))
    const leg = (p: number) => {
      const thigh = Math.sin(p) * wide + 3
      return [thigh, thigh - Math.max(0, Math.cos(p)) * wide * 1.7 - 3]
    }
    ;[out.legF, out.shinF] = leg(phase)
    ;[out.legB, out.shinB] = leg(phase + Math.PI)
    out.hip = s.shape.hip - Math.abs(Math.sin(phase)) * wide * 0.09
    out.lean += clamp((speed - 90) / 14, 0, 12)
    // Arms swing only when they are not busy.
    if (s.prop === 'none' && s.shape.armF < 20) {
      out.armF = -Math.sin(phase) * wide * 0.9
      out.foreF = out.armF + 16 + wide * 0.4
      out.armB = Math.sin(phase) * wide * 0.9
      out.foreB = out.armB + 16 + wide * 0.4
    }
  } else if (s.gait === 'climb') {
    const p = y / 13
    out.legF = 34 + Math.sin(p) * 26; out.shinF = -18 + Math.sin(p) * 10
    out.legB = 34 - Math.sin(p) * 26; out.shinB = -18 - Math.sin(p) * 10
    out.armF = 128 - Math.sin(p) * 24; out.foreF = 150
    out.armB = 128 + Math.sin(p) * 24; out.foreB = 150
  }
  return out
}

export type Person = {
  name: Name
  track: Track
  /** Position in the track, in human seconds. */
  t: number
  loop: boolean
  /** Dead people wait for the creature's hands instead of the clock. */
  broken: boolean
  /** They have met the creature, so it does not matter if they see it. Once this is false, they must not. */
  knows: boolean
  /** Waiting for a sound that has not been made yet. */
  listening: boolean
  /** Eyes on the creature, wherever it goes. */
  watching: boolean
  shown: boolean
}

export const newPerson = (name: Name, track: Track): Person => ({ name, track, t: track.length, loop: false, broken: false, knows: false, listening: false, watching: false, shown: true })

/** How a person looks right now: their track, plus their eyes if they are watching something. */
export const stanceOf = (p: Person, watched: Vec): Stance => {
  const s = p.track.at(p.t)
  if (!p.watching) return s
  const dx = watched.x - s.x, face = dx < 0 ? -1 : 1
  return { ...s, face, head: clamp(Math.atan2(watched.y - (s.y - 90), Math.abs(dx)) * 57, -62, 50) }
}

/** Moves a person along their track by `dt` human seconds, which is negative in play. Returns true when they reach an end. */
export const movePerson = (p: Person, dt: number): boolean => {
  const from = p.t
  let to = from + dt
  const n = p.track.length
  if (p.loop) {
    if (to < 0 || to >= n) {
      cross(p.track, from, to < 0 ? 0 : n)
      to = to < 0 ? to + n : to - n
      p.t = to
      return false
    }
  }
  to = clamp(to, 0, n)
  cross(p.track, from, to)
  p.t = to
  return !p.loop && (dt < 0 ? to <= 0 : to >= n)
}
const cross = (track: Track, from: number, to: number) => {
  track.passSounds(from, to)
  for (const c of track.cues) if ((from > c.t && to <= c.t) || (from <= c.t && to > c.t)) c.run(to > from)
}

const rad = Math.PI / 180
export type Joints = Record<'hip' | 'chest' | 'neck' | 'head' | 'elbowF' | 'handF' | 'elbowB' | 'handB' | 'kneeF' | 'footF' | 'kneeB' | 'footB', Vec>

/** Works out where everything is for a stance. */
export const joints = (s: Stance): Joints => {
  const at = (x: number, h: number): Vec => ({ x: s.x + s.face * x, y: s.y - s.lift - h })
  const from = (x: number, h: number, angle: number, len: number): [number, number] => [x + Math.sin(angle * rad) * len, h - Math.cos(angle * rad) * len]
  const hip: [number, number] = [s.hipX, s.hip]
  const chest: [number, number] = [hip[0] + Math.sin(s.lean * rad) * 27, hip[1] + Math.cos(s.lean * rad) * 27]
  const neck: [number, number] = [hip[0] + Math.sin(s.lean * rad) * 32, hip[1] + Math.cos(s.lean * rad) * 32]
  const head: [number, number] = [neck[0] + Math.sin(s.head * rad) * 13, neck[1] + Math.cos(s.head * rad) * 13]
  const arm = (a: number, b: number) => { const e = from(...chest, a, 17); return [e, from(...e, b, 17)] as const }
  const leg = (a: number, b: number) => { const k = from(...hip, a, 23); return [k, from(...k, b, 23)] as const }
  const [ef, hf] = arm(s.armF, s.foreF), [eb, hb] = arm(s.armB, s.foreB)
  const [kf, ff] = leg(s.legF, s.shinF), [kb, fb] = leg(s.legB, s.shinB)
  return { hip: at(...hip), chest: at(...chest), neck: at(...neck), head: at(...head), elbowF: at(...ef), handF: at(...hf), elbowB: at(...eb), handB: at(...hb), kneeF: at(...kf), footF: at(...ff), kneeB: at(...kb), footB: at(...fb) }
}
