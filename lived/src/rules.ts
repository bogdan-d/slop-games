// How the creature touches the world, and what happens when the world notices.
import { coreRadius, moveCreature, nearestHand } from './creature.ts'
import { movePerson, stanceOf } from './crew.ts'
import type { Person } from './crew.ts'
import type { Look } from './draw/creature.ts'
import type { Camera } from './draw/scene.ts'
import type { Input } from './input.ts'
import { clamp, damp, dist, hash, lerp, turn } from './math.ts'
import type { Vec } from './math.ts'
import { RATE, cutTo, mark, record, reel, unpack } from './record.ts'
import { bar, canSee, gapIds, gapOf, inBox, isBarred, roomAt, rooms, setShut, shut } from './ship.ts'
import type { GapId, RoomId } from './ship.ts'
import { coneOf, inCone } from './sight.ts'
import { note, sfx } from './sound.ts'
import { BEAT, NOTES } from './tune.ts'
import { say } from './ui.ts'
import { world as w } from './world.ts'
import type { Thing } from './world.ts'

export type Job = {
  /** Someone to be put back on their feet: their track is scrubbed by the creature's hands. */
  person: Person | null
  thing: Thing | null
  need: number
  secs: number
  held: number
  size: readonly [number, number]
  stain: readonly [number, number]
  finished: boolean
}
type Tune = { from: number; to: number; i: number; wait: number; by: 'creature' | 'AVA'; at: () => Vec }

export const game = {
  /** On the tape nothing is simulated: the script shows recorded frames. */
  playing: true,
  look: 'self' as Look,
  /** Which way human time runs for us: -1 while playing, 1 at the very end. */
  dir: -1 as -1 | 1,
  control: false,
  input: { x: 0, y: 0, mend: false, hum: false, press: false } as Input,
  /** Space must be let go once before it counts again. */
  mendReady: true,
  job: null as Job | null,
  tune: null as Tune | null,
  /** Times the creature has started humming, and whether it is waiting to. */
  hums: 0,
  humDue: false,
  /** Lit dots in the row of seventeen: drops in hand, or notes sung. */
  dots: 0,
  rewind: null as { to: number; line: string } | null,
  exposure: 0,
  exposedAt: 0,
  grace: 0,
  camera: { x: 200, y: 440, h: 660 } as Camera,
  /** Story may borrow the camera. */
  shot: null as (Camera & { rate: number }) | null,
  gates: new Map<GapId, () => boolean>(),
  /** Runs every step after people have moved: values that follow from where someone is in their track. */
  link: null as (() => void) | null,
  script: null as Generator<void, void, void> | null,
  noteAt: 0,
  refused: 0,
  /** Brightness of the picture, and where it is heading. */
  fade: 0,
  fadeTo: 1,
  fadeRate: 1.6,
}

export const heart = (): Vec => w.creature.spine[3]
const reachNow = () => (240 + 420 * w.creature.size) * 0.078
const she = (p: Person) => (p.name === 'TUT' || p.name === 'OTTO' ? 'He' : 'She')

/** Can this person see the creature from where they stand, looking anywhere they like? */
export const inSightOf = (p: Person) => {
  const s = stanceOf(p, w.creature.p), h = heart()
  return !w.hidden && dist(s.x, s.y - 88, h.x, h.y) < 620 && canSee(s.x, s.y - 88, h.x, h.y)
}

const peopleIn = (room: RoomId | undefined) => w.people.filter(p => { const s = p.track.at(p.t); return p.shown && roomAt(s.x, s.y - 40) === room })

export const startTune = (by: Tune['by'], from: number, to: number, at: () => Vec) => { game.tune = { by, from, to, i: from, wait: 0, at } }

const hum = () => {
  if (game.tune || !w.creatureShown && w.pearl < 1) return
  // Someone calm would have heard it, and they did not.
  const h = heart()
  if (game.dir < 0 && peopleIn(roomAt(h.x, h.y)).some(p => !p.broken && !p.knows && !p.listening && p.track.at(p.t).shut < 0.5)) {
    if (w.time - game.refused > 6) { game.refused = w.time; say('Not so close.', true) }
    return
  }
  game.hums++
  startTune('creature', humFrom.first, humFrom.last, () => (w.pearl >= 1 ? w.pearlAt : heart()))
}
/** Which notes the hum key sings: all of them, or the half that answers. */
export const humFrom = { first: 0, last: NOTES.length }

const stepTune = (dt: number) => {
  const c = w.creature, t = game.tune
  const singing = t?.by === 'creature'
  c.hum = damp(c.hum, singing ? 1 : 0, 8, dt)
  if (t) {
    t.wait -= dt
    if (t.wait <= 0) {
      if (t.i >= t.to) game.tune = null
      else {
        const n = NOTES[t.i], at = t.at()
        note(t.i, t.by === 'creature' ? 'hum' : 'voice', at.x)
        if (singing) { w.rings.push({ x: at.x, y: at.y, age: 0 }); w.heard = Math.min(1, w.heard + 0.16) }
        t.wait = n.beats * BEAT
        t.i++
      }
    }
  }
  for (const r of w.rings) r.age += dt
  w.rings = w.rings.filter(r => r.age < 1.6)
  w.heard = Math.max(w.heard - dt * 0.02, Math.min(w.heard, 0.45))
}

const collect = (dt: number) => {
  const c = w.creature, reach = reachNow()
  const near = (x: number, y: number, r: number) =>
    dist(c.p.x, c.p.y, x, y) < r + coreRadius(c) * 0.5 || c.limbs.some(l => dist(l.foot.x, l.foot.y, x, y) < r * 0.55) || dist(c.spine[5].x, c.spine[5].y, x, y) < r
  const loose = w.things.filter(t => t.kind === 'drop' && !t.locked && !t.going && t.t === 1)
  const whole = game.dir < 0 ? 0 : 1
  for (const t of w.things) {
    if (t.kind === 'coupling' || t.locked) continue
    if (!t.going) {
      if (t.t === whole || (t.kind === 'drop' && game.dir > 0) || !w.creatureShown) continue
      // Floor drops leap further than ones on walls and ceilings, and the last few come by themselves.
      const far = t.kind !== 'drop' ? reach * 1.15 : Math.sin(t.angle) < -0.5 ? reach * 1.5 : reach * 1.1
      const last = t.kind === 'drop' && loose.length <= 3 && dist(c.p.x, c.p.y, t.x, t.y) < 420
      if (!last && !near(t.fx, t.fy, far) && !near(t.x, t.y - 8, far * 0.8)) continue
      if (t.kind === 'drop' && !last && !canSee(c.p.x, c.p.y, t.x + Math.cos(t.angle) * 3, t.y + Math.sin(t.angle) * 3)) continue
      t.going = true
      if (t.kind === 'drop') { launch(t); continue }
      if (t.t <= 1) sfx(SOUND_OF[t.kind], { x: t.x, gain: LOUD[t.kind], rate: 0.9 + hash(t.seed) * 0.3 })
    }
    const before = t.t
    if (t.kind === 'drop') {
      t.t = Math.max(0, t.t - dt * t.pace)
      if (t.t <= 0) { c.carried++; mark('drop') }
    } else {
      const speed = t.kind === 'scratch' ? 1.6 : t.kind === 'blanket' ? 0.55 : 1.35
      t.t = game.dir < 0 ? Math.max(0, t.t - dt * speed) : Math.min(1, t.t + dt * speed)
      if (before > 1 && t.t <= 1) sfx(SOUND_OF[t.kind], { x: t.x, gain: LOUD[t.kind] * 0.7, rate: 0.85 + hash(t.seed) * 0.4 })
    }
    if (t.t === whole || t.t <= 0) t.going = false
  }
}
/** Sends a drop to the hands. One note at a time, so the tune is always a tune: the note swells as the drop flies and stops as it lands. */
const launch = (t: Thing) => {
  const hand = nearestHand(w.creature, t.x, t.y), now = w.time
  t.going = true
  game.noteAt = Math.max(now + clamp(dist(hand.x, hand.y, t.x, t.y) / 340, 0.24, 0.6), game.noteAt + 0.15)
  t.pace = 1 / (game.noteAt - now)
  const ahead = w.things.filter(d => d.kind === 'drop' && d.going).length - 1
  note((Math.floor(w.creature.carried) + ahead) % NOTES.length, 'drop', t.x, game.noteAt - now)
}
const LOUD = { drop: 0, smash: 1, tip: 0.55, scratch: 0.45, flower: 0.4, blanket: 0.5, coupling: 0.5 } as const
const SOUND_OF = { drop: 'smash', smash: 'smash', tip: 'knock', scratch: 'scrape', flower: 'leaf', blanket: 'cloth', coupling: 'knock' } as const

/** Everything still broken in a room comes back together: in human time, it broke in the struggle. */
const repair = (room: RoomId) => {
  const b = rooms[room]
  w.things.forEach((t, i) => { if (t.kind !== 'drop' && t.kind !== 'coupling' && t.kind !== 'blanket' && !t.going && t.t === 1 && inBox(b, t.x, t.y, 30)) { t.t = 1.05 + hash(i * 3) * 1.1; t.going = true } })
}

const stepGaps = (dt: number) => {
  const c = w.creature
  for (const id of gapIds) {
    const g = gapOf(id)
    const shutting = shut[id]
    w.gaps[id] = clamp(w.gaps[id] + (shutting ? -dt : dt) * (g.from ? (shutting ? 1.7 : 0) : 2.8))
    if (!g.from || shutting) continue
    const ready = game.gates.get(id)
    if (ready) {
      const ok = ready()
      bar(id, !ok)
      if (!ok && inBox(g, c.p.x, c.p.y, coreRadius(c) + 10) && w.time - game.refused > 5) { game.refused = w.time; say('Not yet.', true) }
    }
    if (isBarred(id) || !w.creatureShown) continue
    // Once all of it is on the other side. (Every torn gap is on the way, and is only ever used in one direction.)
    const beyond = (n: Vec) => (g.flat ? n.y - (g.y0 + g.y1) / 2 : n.x - (g.x0 + g.x1) / 2) * g.from! < 0 && !inBox(g, n.x, n.y, 4 * c.size)
    if (c.spine.every(beyond)) {
      // It never leaves a hole open, and anything still lying on the far side comes through after it.
      setShut(id, true)
      const left = g.flat ? roomAt((g.x0 + g.x1) / 2, g.from < 0 ? g.y0 : g.y1) : roomAt(g.from < 0 ? g.x0 : g.x1, (g.y0 + g.y1) / 2)
      if (left !== roomAt(c.p.x, c.p.y)) for (const t of w.things) if (t.kind === 'drop' && t.t === 1 && !t.going && !t.locked && roomAt(t.x, t.y) === left) launch(t)
      sfx(id === 'medWindow' ? 'smash' : 'clang', { x: g.x0, gain: 0.8 })
    }
  }
}

/** Where the hands go for the current job. */
const jobAt = (job: Job): Vec => {
  if (job.thing) return { x: job.thing.x, y: job.thing.y }
  const s = job.person!.track.at(job.person!.t)
  return { x: s.x + Math.sin((s.lean * Math.PI) / 180) * 24 * s.face, y: s.y - s.lift - s.hip - Math.cos((s.lean * Math.PI) / 180) * 24 }
}
const jobReady = (job: Job) => job.held > 0 || w.creature.carried >= job.need || game.dir > 0
export const jobNear = (job: Job) => {
  const at = jobAt(job), h = w.creature.p
  // Once it has hold of someone, nothing comes between them.
  return dist(h.x, h.y, at.x, at.y) < 96 + 120 * w.creature.size && (job.held > 0 || canSee(h.x, h.y, at.x, at.y - 6))
}

const stepJob = (dt: number): Vec | null => {
  const job = game.job, c = w.creature
  c.grip = null
  if (!job || job.finished) {
    // Someone who cannot be mended yet still deserves an answer.
    const early = !job && game.dir < 0 && game.control && game.input.mend && w.time - game.refused > 5 && w.people.some(p => { const s = p.track.at(p.t); return p.broken && p.shown && dist(c.p.x, c.p.y, s.x, s.y - 30) < 60 + 60 * c.size })
    if (early) { game.refused = w.time; say('Not yet.', true) }
    return null
  }
  const near = jobNear(job)
  if (near && game.input.mend && game.mendReady && !jobReady(job)) {
    if (w.time - game.refused > 5) { game.refused = w.time; say(`Some of ${she(job.person!) === 'He' ? 'him' : 'her'} was still over there.`, true) }
    return null
  }
  const holding = near && game.input.mend && game.mendReady && jobReady(job)
  const was = job.held
  job.held = clamp(job.held + (holding ? dt : -dt * 0.6), 0, job.secs)
  if (was === 0 && !holding) return null
  if (was === 0) sfx(job.person ? 'swell' : 'spark', { x: c.p.x, gain: 0.5 })
  const k = job.held / job.secs, u = clamp(k)
  if (job.person) {
    const p = job.person, from = p.t
    p.t = p.track.length * (game.dir < 0 ? 1 - u : u)
    p.track.passSounds(from, p.t)
    c.carried = job.need * (game.dir < 0 ? 1 - u : u)
    c.size = lerp(job.size[0], job.size[1], u)
    c.stain = lerp(job.stain[0], job.stain[1], u)
    if (game.dir < 0 && u > 0.5 && was / job.secs <= 0.5) { const r = roomAt(c.p.x, c.p.y); if (r) repair(r) }
  } else if (job.thing) job.thing.t = 1 - u
  if (k >= 1) { job.finished = true; mark('mended'); return null }
  // The creature leans over whoever it is holding, from the side they are facing.
  const at = jobAt(job)
  c.grip = at
  if (!holding) return null
  const s = job.person ? job.person.track.at(job.person.t) : null
  const side = s ? Math.sign(s.face) || 1 : Math.sign(c.p.x - at.x) || 1
  // Close enough for its real arms to reach.
  const goal = { x: at.x + side * (3 + 42 * c.size), y: at.y - 3 - 32 * c.size }
  const d = dist(c.p.x, c.p.y, goal.x, goal.y)
  c.facing += turn(c.facing, Math.atan2(at.y - c.p.y, at.x - c.p.x)) * (1 - Math.exp(-6 * dt))
  const ease = Math.max(d, 24 + 40 * c.size)
  return { x: (goal.x - c.p.x) / ease, y: (goal.y - c.p.y) / ease }
}

/** Takes back the last moments: the creature, the people and the clock all go together. */
export const undo = (line: string, fromFrame: number, at: Vec) => {
  if (game.rewind) return
  w.crack = { x: at.x, y: at.y, age: 0 }
  sfx('crack', { x: at.x, gain: 0.9, plain: true })
  w.rings = []
  game.rewind = { to: Math.max(reel.floor, fromFrame), line }
}

const stepRewind = (dt: number) => {
  const r = game.rewind!
  if (w.crack) w.crack.age += dt
  // Let the crack be seen before anything moves.
  if (w.crack && w.crack.age < 0.22) return
  const left = reel.frames.length - Math.ceil(dt * RATE * 3.4)
  if (left > r.to && reel.frames.length > 1) {
    cutTo(left)
    unpack(reel.frames[reel.frames.length - 1])
    return
  }
  w.creature.v = { x: 0, y: 0 }
  game.rewind = null
  game.exposure = 0
  game.grace = 1.3
  game.tune = null
  say(r.line, true)
}

const watchers = (dt: number) => {
  game.grace = Math.max(0, game.grace - dt)
  const h = heart()
  w.hidden = w.covers.some(b => inBox(b, h.x, h.y))
  if (game.dir > 0 || !w.creatureShown || !game.control) { game.exposure = 0; return }
  const who = w.people.find(p => {
    if (!p.shown || p.broken || p.knows) return false
    const cone = coneOf(stanceOf(p, w.creature.p), w.power)
    return cone !== null && !w.hidden && inCone(cone, h.x, h.y)
  })
  if (!who || game.grace > 0) { game.exposure = Math.max(0, game.exposure - dt * 2); return }
  if (game.exposure === 0) { game.exposedAt = reel.frames.length; sfx('ringing', { x: h.x, gain: 0.11, plain: true }) }
  game.exposure += dt
  if (game.exposure > 0.5) {
    const s = who.track.at(who.t)
    undo(`${she(who)}'d have remembered.`, game.exposedAt - RATE, { x: s.x + s.face * 8, y: s.y - 92 })
  }
}

const stepCamera = (dt: number) => {
  const c = w.creature, cam = game.camera
  let goal: Camera = { x: c.p.x + c.v.x * 0.28, y: c.p.y + c.v.y * 0.16, h: 240 + 420 * c.size }, rate = 3.2
  if (game.job && game.job.held > 0) { const at = jobAt(game.job); goal = { x: (at.x + c.p.x) / 2, y: (at.y + c.p.y) / 2, h: goal.h * 0.82 }; rate = 2 }
  // Keep the floor low in the picture when the view is close, so there is a room to look at and not a void.
  const room = roomAt(c.p.x, c.p.y)
  if (room && goal.h < 460) goal.y = Math.min(goal.y, rooms[room].y1 - goal.h * 0.2)
  if (game.shot) { goal = game.shot; rate = game.shot.rate }
  cam.x = damp(cam.x, goal.x, rate, dt); cam.y = damp(cam.y, goal.y, rate, dt); cam.h = damp(cam.h, goal.h, rate * 0.7, dt)
}

export const step = (dt: number) => {
  w.time += dt
  game.fade += clamp(game.fadeTo - game.fade, -dt * game.fadeRate, dt * game.fadeRate)
  if (!game.playing) { if (game.script?.next().done) game.script = null; return }
  if (game.rewind) return stepRewind(dt)
  if (w.crack && (w.crack.age += dt) > 1) w.crack = null
  if (!game.input.mend) game.mendReady = true
  w.clock += game.dir * dt
  for (const p of w.people) if (!p.broken) movePerson(p, game.dir * dt)
  if (game.script?.next().done) game.script = null
  game.link?.()
  const pulled = stepJob(dt)
  const want = pulled ?? (game.control ? { x: game.input.x, y: game.input.y } : { x: 0, y: 0 })
  if (w.creatureShown) moveCreature(w.creature, want, dt, (x, y) => sfx('tap', { x, y, gain: 0.05 + 0.16 * w.creature.size, rate: 1.5 - 0.6 * w.creature.size }))
  // Pressed while someone else is singing, it waits for them to finish.
  game.humDue = game.control && (game.humDue || game.input.hum)
  if (game.humDue && game.tune?.by !== 'AVA') { game.humDue = false; hum() }
  collect(dt)
  stepGaps(dt)
  stepTune(dt)
  watchers(dt)
  game.dots = game.tune && w.creature.carried < 1 ? game.tune.i : w.creature.carried
  if (reel.on) record(dt)
  stepCamera(dt)
}
