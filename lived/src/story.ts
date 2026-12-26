// The night aboard, told from the wrong end.
// Tracks are written forwards, the way it happened to people. The scripts are written backwards, the way it happened to the creature.
import { place } from './creature.ts'
import { Track, newPerson } from './crew.ts'
import type { Name, Person, PoseName, Shape } from './crew.ts'
import type { Item } from './draw/items.ts'
import { TAU, clamp, dist, hash, lerp, ramp, smooth } from './math.ts'
import { clearReel, holdHere, mark, reel } from './record.ts'
import { game, heart, humFrom, inSightOf, startTune, undo } from './rules.ts'
import type { Job } from './rules.ts'
import { L, M, U, bar, canSee, gapIds, isBarred, rooms, setShut } from './ship.ts'
import type { GapId } from './ship.ts'
import { setBed, setTimeDirection, sfx } from './sound.ts'
import type { BedName } from './sound.ts'
import { ANSWER, NOTES } from './tune.ts'
import { callKey, captionBusy, clockText, hush, say, showClock } from './ui.ts'
import { world as w } from './world.ts'
import type { Thing } from './world.ts'

export type Beat = Generator<void, void, void>

// ---- Grammar for scripts -------------------------------------------------------------------

export function* until(ok: () => boolean): Beat { while (!ok()) yield }
export function* wait(secs: number): Beat { const end = w.time + secs; while (w.time < end) yield }

/** Someone lives through a track. In play that means from its end to its beginning. */
export function* play(p: Person, track: Track): Beat {
  Object.assign(p, { track, t: game.dir < 0 ? track.length : 0, loop: false, broken: false })
  holdHere()
  yield* until(() => (game.dir < 0 ? p.t <= 0 : p.t >= track.length))
}
export const loop = (p: Person, track: Track, at = 0.999) => { Object.assign(p, { track, t: track.length * at, loop: true, broken: false }); holdHere() }

/** Waits for the creature to mend someone, then leaves them on their feet, staring at it. */
function* mend(p: Person, track: Track, size: Job['size'], stain: Job['stain'], need = 17, secs = 4.6): Beat {
  Object.assign(p, { track, t: track.length, loop: false, broken: true })
  game.job = { person: p, thing: null, need, secs, held: 0, size, stain, finished: false }
  yield* until(() => game.job!.finished)
  game.job = null
  Object.assign(p, { t: 0, broken: false, knows: true, watching: true })
  holdHere()
}

/** They forget it the moment it is out of their sight: that is when, for them, it first appeared. */
function* forget(p: Person): Beat {
  let seen = w.time
  yield* until(() => { if (inSightOf(p)) seen = w.time; return w.time - seen > 0.3 })
  p.knows = p.watching = false
  holdHere()
}

/** They are waiting for a sound. It has to be made. After `nudge` seconds the hum key starts to call. */
function* listenFor(p: Person, nudge: number, lines: string[] = []): Beat {
  p.listening = true
  const before = game.hums, from = w.time
  for (const l of lines) say(l)
  yield* until(() => { if (w.time - from > nudge) callKey('hum', true); return game.hums > before })
  callKey('hum', false)
  p.listening = false
  mark('heard')
  holdHere()
}

/** The ship's clock falls away to an earlier hour. */
function* hourBefore(from: number, to: number, change: () => void): Beat {
  game.control = false
  game.fadeTo = 0; game.fadeRate = 1.8
  yield* wait(0.65)
  hush()
  showClock(clockText(from))
  yield* wait(0.55)
  const start = w.time
  yield* until(() => { const u = clamp((w.time - start) / 1.5); showClock(clockText(lerp(from, to, smooth(u)))); return u >= 1 })
  change()
  yield* wait(0.6)
  showClock(null)
  game.fadeTo = 1
  game.control = true
}

// ---- Set dressing --------------------------------------------------------------------------

const thing = (kind: Thing['kind'], x: number, y: number, fx: number, fy: number, angle = 0, item?: Item): Thing => {
  const t: Thing = { kind, x, y, fx, fy, angle, seed: w.things.length * 17 + Math.round(x), t: 1, going: false, locked: false, pace: 2.5, ...(item ? { item } : {}) }
  w.things.push(t)
  return t
}
/** Blood on a surface: `up` lies on a floor, `down` hangs from a ceiling. */
const FACING = { up: -TAU / 4, down: TAU / 4, right: 0, left: TAU / 2 }
const drops = (...at: [number, number, keyof typeof FACING][]) => at.map(([x, y, f]) => thing('drop', x, y, x, y, FACING[f]))
const smash = (item: Item, x: number, y: number, fx: number, floor: number) => thing('smash', x, y, fx, floor, 0, item)
const tip = (item: Item, x: number, y: number, fx: number, way: 1 | -1) => thing('tip', x, y, fx, y, way, item)
const scratch = (x: number, y: number, angle: number) => thing('scratch', x, y, x, y, angle)

export const person = (name: Name, track: Track): Person => { const p = newPerson(name, track); w.people.push(p); return p }
/** Someone who is only there to be found later, or earlier. */
const extra = (name: Name, x: number, y: number, pose: PoseName, face: 1 | -1 = 1, part: Partial<Shape> = {}) => {
  const p = person(name, new Track(x, y, face).hold(pose, 4, part))
  p.broken = p.track.at(1).wound > 0; p.loop = true
  return p
}

/** What it looks like, from their end, when the creature comes. */
const taken = (t: Track, x1: number, x2: number, end: PoseName, voice: number, part: Partial<Shape> & { face?: 1 | -1 } = {}) => t
  .hold('scared', 0.5)
  .sound('cry', 0.42, voice).hold('scared', 0.45)
  .sound('swell', 0.8).hold('dangle', 0.6, { lift: 34, x: x1 })
  .hold('arch', 0.75, { lift: 50, wound: 1 })
  .hold('limp', 0.6, { lift: 40, wound: 1, x: x1 })
  .hold(end, 0.5, { x: x2, pool: 0.1, ...part }).sound('thud', 0.6)
  .hold(end, 0.9, part)

type Chapter = {
  clock: number
  start: { x: number; y: number; angle: number; size: number; stain: number }
  bed: BedName
  power: number
  open: GapId[]
  /** Doors that will open for people while the creature is about, but not for it. */
  notForUs?: GapId[]
  build: () => () => Beat
}
export const at = (h: number, m: number) => (h * 60 + m) * 60

// ---- 05:50 ---------------------------------------------------------------------------------

const heating: Chapter = {
  clock: at(5, 50), start: { x: 196, y: 436, angle: 0.3, size: 1, stain: 1 }, bed: 'stove', power: 0,
  open: ['boothDoor', 'medWindow'], notForUs: ['aftHatchUp'],
  build() {
    // She came down the ladder, followed the blood, and shut herself in with it.
    const arrive = new Track(980, U, -1).opens('aftHatchUp').hold('stand', 0.4).climb(M).shuts('aftHatchUp').walk(906, 70).hold('stand', 0.5, { head: 20 })
      .walk(842, 60).hold('stand', 0.5, { armB: -60, foreB: -70 }).sound('bolt', 0.7).shuts('bulkhead').say('JUST ME, THEN.', 2.4).hold('stand', 1.3, { armB: -60, foreB: -70 })
      .walk(566, 62).say('COME ON, THEN.', 2.6).hold('stand', 1.8, { fear: 0.35, smile: -0.4 })
    const struck = new Track(566, M, -1)
      .hold('scared', 0.45).sound('cry', 0.42, 0.92).hold('scared', 0.5)
      .sound('swell', 0.8).hold('dangle', 0.6, { lift: 34, x: 540 }).hold('arch', 0.8, { lift: 50, wound: 1, x: 500 })
      .hold('limp', 0.6, { lift: 30, wound: 1, x: 440, face: 1, shut: 0 }).hold('slumped', 0.5, { x: 396, shut: 0.1, pool: 0.1, face: 1 }).sound('thud', 0.6).hold('slumped', 0.8, { shut: 0.1, pool: 0.7, head: 12, sight: 1 })
    // Dying, she turned the heating on.
    const lever = new Track(396, M, 1).hold('slumped', 1.6, { shut: 0.1, pool: 0.7, head: 4 })
      .say('WARM ENOUGH?', 2.4).hold('kneel', 1.3, { x: 408, wound: 1, pool: 0.8, lean: 2, head: -12, armF: 128, foreF: 150, smile: 0.1 })
      .sound('bolt', 0.8).hold('kneel', 0.45, { wound: 1, pool: 0.8, lean: 16, head: 8, armF: 58, foreF: 66, smile: 0 }).sound('fire', 1)
      .hold('slumped', 0.8, { x: 396, shut: 0.4 }).hold('slumped', 4)
    const pull = 2.9, lit = 3.35
    const viv = person('VIV', lever)
    // She has known where it is all along.
    viv.broken = viv.knows = true
    extra('AYA', 1424, M, 'onFront', -1); extra('MIM', 1340, M, 'onBack', -1); extra('TUT', 534, L, 'onFront'); extra('OTTO', 1792, M, 'onFront'); extra('AVA', 2330, L, 'onBack', -1)
    w.flares = [{ at: { node: 5 }, home: 0, heat: 0 }, { at: { node: 9 }, home: 0, heat: 0 }]

    drops([268, 506, 'up'], [314, 506, 'up'], [352, 474, 'up'], [404, M, 'up'], [470, M, 'up'], [534, M, 'up'], [598, M, 'up'], [660, 388, 'left'], [660, 344, 'left'],
      [628, 310, 'down'], [576, 310, 'down'], [522, 310, 'down'], [468, 310, 'down'], [412, 310, 'down'], [364, 334, 'right'], [364, 366, 'right'], [444, M, 'up'])
    smash('mug', 634, 392, 610, M); smash('frame', 490, 354, 468, M); smash('bottle', 616, 392, 640, M)
    tip('stool', 516, M, 548, 1); scratch(560, 452, 0.5); scratch(428, 372, -0.35); scratch(770, 384, 0.12); scratch(1030, 470, 1.3)
    tip('toolbox', 924, M, 936, 1)

    game.link = () => {
      if (viv.track !== lever) return
      w.lever = ramp(pull, lit, viv.t); w.fire = ramp(lit, lit + 1.5, viv.t); w.creature.burn = w.fire
      setShut('stoveDoor', viv.t > pull + 0.2)
    }
    w.fire = 1; w.lever = 1
    setShut('stoveDoor', true); w.gaps.stoveDoor = 0

    return function* () {
      const c = w.creature
      c.curl = 1
      game.control = false
      yield* wait(1.6)
      say('It was warm. It was a bit much.')
      // Uncurls at the first touch of the keys, or by itself.
      const from = w.time
      yield* until(() => w.time - from > 7 || Math.hypot(game.input.x, game.input.y) > 0.3)
      const uncurl = w.time
      yield* until(() => { c.curl = 1 - clamp((w.time - uncurl) / 1.3); return c.curl <= 0 })
      game.control = true
      yield* wait(3.2)
      viv.broken = false
      yield* until(() => viv.t < pull)
      say('She did that for me.')
      yield* until(() => viv.t <= 0)
      yield* until(() => c.carried > 0)
      say('Someone had spilled.')
      const job = mend(viv, struck, [1, 0.88], [1, 0.8])
      job.next()
      yield* until(() => c.carried >= 17 && dist(c.p.x, c.p.y, 420, 500) < 250)
      say('I knew what to do.')
      callKey('mend', true)
      yield* until(() => game.job!.held > 0)
      callKey('mend', false)
      yield* until(() => game.job!.held > 3)
      say('She was very loud about it.')
      // Her eyes stay on it all the way out.
      yield* job
      yield* wait(0.5)
      const leaving = play(viv, arrive)
      leaving.next()
      yield* wait(3.4)
      say("She never turned her back on me. I think it's manners.")
      yield* until(() => !isShut('bulkhead'))
      say('She got the door.')
      yield* leaving
      viv.shown = false
      yield* until(() => c.p.x > 930)
    }
  },
}
const isShut = (id: GapId) => w.gaps[id] < 0.5

// ---- 04:40 ---------------------------------------------------------------------------------

const flares: Chapter = {
  clock: at(4, 40), start: { x: 940, y: 440, angle: 0, size: 0.88, stain: 0.8 }, bed: 'siege', power: 0,
  open: ['boothDoor', 'bulkhead', 'medWindow', 'medFloor'],
  build() {
    const STAND = 1402, GUN = { x: STAND - 36, y: M - 74 }
    const targets = [{ x: rooms.medbay.x0 + 2, y: 468 }, { x: 1196, y: rooms.medbay.y0 + 2 }, { x: rooms.medbay.x0 + 2, y: 414 }, { x: 1282, y: rooms.medbay.y0 + 2 }]
    const aim = (to: { x: number; y: number }) => 90 - Math.atan2(to.y - (M - 73), STAND - to.x) * 57.3
    // Before: they were holding hands. Then the floor opened.
    const together = new Track(1444, M, -1).hold('stand', 6, { armF: 24, foreF: 40, fear: 0.4 })
    const flinch = new Track(1444, M, -1).hold('stand', 0.6, { armF: 24, foreF: 40, fear: 0.4 }).retreat(1522, 90).hold('scared', 0.8)
    // Three breaths later she goes back for Mim, and for the flare gun Mim had kept by her.
    const grief = new Track(1522, M, -1).feel({ tears: 1, smile: -1 }).hold('scared', 0.8, { fear: 0.7 }).walk(1408, 66).say('MIM. GET UP.', 3).hold('kneel', 1.6, { head: 38, armF: 44, foreF: 66 }).hold('weep', 1.9)
      .holding('flaregun').hold('kneel', 0.6, { armF: 20, foreF: 40 }).feel({ tears: 0.4 }).hold('aim', 0.7, { x: STAND, armF: 60, foreF: 70 })
    const cries = new Track(1522, M, -1).feel({ tears: 1 }).hold('scared', 3, { fear: 0.3, armF: 60, foreF: 140 })
    const SHOT = 2.45, FLY = 0.28, STEADY = 0.45
    const shoot = new Track(STAND, M, -1).holding('flaregun').feel({ tears: 0.3 })
    for (let k = 0; k < 6; k++) {
      const a = aim(targets[k] ?? { x: 1290, y: 400 + (k - 4) * 40 })
      if (k === 0) shoot.say('HOLD STILL.', 1.9)
      shoot.hold('aim', STEADY, { armF: a, foreF: a, armB: a - 14, foreB: a, head: a - 92, blend: 0.3 }).sound('flare', 0.75)
        .hold('aim', 0.12, { armF: a + 16, foreF: a + 20, armB: a, foreB: a + 16, lean: -10, head: a - 92, blend: 0.05 })
        .hold('aim', SHOT - STEADY - 0.12, { armF: a, foreF: a, armB: a - 14, foreB: a, head: a - 92 })
    }
    const ayaDies = taken(new Track(STAND, M, -1).holding('flaregun'), 1396, 1424, 'onFront', 1.12)
    const mimWaits = new Track(1404, M, -1).say('HOLD MY HAND.', 2.8).hold('stand', 6, { armB: -20, foreB: -38, fear: 0.5, smile: -0.3 })
    const mimDies = taken(new Track(1404, M, -1), 1366, 1340, 'onBack', 0.86)

    const aya = person('AYA', ayaDies), mim = person('MIM', mimDies)
    aya.t = ayaDies.length; mim.t = mimDies.length; aya.broken = mim.broken = true
    const viv = person('VIV', new Track(2250, U, 1).hold('stand', 5)); viv.loop = true; viv.shown = true
    extra('TUT', 534, L, 'onFront'); extra('OTTO', 1792, M, 'onFront'); extra('AVA', 2330, L, 'onBack', -1)

    drops([912, M, 'up'], [1034, M, 'up'], [1062, M, 'up'], [1080, 486, 'left'], [1080, 440, 'left'], [1092, 394, 'up'], [1104, 446, 'right'], [1122, M, 'up'], [1240, M, 'up'], [1272, M, 'up'],
      [1300, 310, 'down'], [1340, 310, 'down'], [1380, 310, 'down'], [1312, M, 'up'], [1366, M, 'up'], [1386, M, 'up'], [1452, M, 'up'])
    const hers = drops([1120, 310, 'down'], [1160, 310, 'down'], [1236, 310, 'down'], [1262, 310, 'down'], [1330, 310, 'down'], [1104, 432, 'right'], [1104, 494, 'right'], [1104, 516, 'right'],
      [1138, M, 'up'], [1226, M, 'up'], [1256, M, 'up'], [1288, M, 'up'], [1320, M, 'up'], [1480, M, 'up'], [1510, M, 'up'], [1466, 310, 'down'], [1510, 310, 'down'])
    for (const d of hers) d.locked = true
    tip('drip', 1390, M, 1396, 1); smash('beaker', 1248, 386, 1230, M); smash('jar', 1282, 356, 1268, M); smash('screen', 1520, 440, 1500, M)
    scratch(1420, 400, -0.2); scratch(1180, 440, 0.4)

    w.flares = [...targets.map(p => ({ at: p, home: 0, heat: 0 })), { at: { node: 9 }, home: 0, heat: 0 }, { at: { node: 5 }, home: 0, heat: 0 }]
    w.gun = GUN
    game.gates.set('medFloor', () => mended)
    let mended = false
    game.link = () => {
      // Everything about a flare follows from where Aya is in the shooting.
      if (aya.track === ayaDies || aya.track === grief) return
      const k = clamp(Math.floor(aya.t / SHOT), 0, 5), u = aya.t - k * SHOT
      w.aimLine = null
      w.flares.forEach((f, i) => {
        if (aya.track !== shoot) { f.home = 1; f.heat = 0; return }
        if (i !== k) { f.home = i > k ? 1 : 0; f.heat = 0; return }
        f.home = 1 - clamp((u - STEADY) / FLY)
        f.heat = f.home >= 1 ? 0 : 1 - clamp((u - STEADY - FLY) / (SHOT - STEADY - FLY))
        if ('x' in f.at && f.home <= 0) w.aimLine = { x0: f.at.x, y0: f.at.y, x1: GUN.x, y1: GUN.y, warn: f.heat }
      })
    }

    return function* () {
      const c = w.creature
      yield* until(() => c.p.x > 1040)
      say('Somebody had left the wall open.')
      const job = mend(aya, ayaDies, [0.88, 0.76], [0.8, 0.62])
      job.next()
      yield* until(() => game.job!.held > 1.6)
      say('There is only so much of us to go round.')
      yield* job
      aya.watching = false
      yield* wait(0.4)
      say('She had six lights. I kept being in the way.')
      // Six flares go home. The two in the creature go first and need a clear way to the gun; the four in the walls need it out of theirs.
      Object.assign(aya, { track: shoot, t: shoot.length, broken: false })
      holdHere()
      let k = 5, began = reel.frames.length
      while (aya.t > 0) {
        const now = clamp(Math.floor(aya.t / SHOT), 0, 5), u = aya.t - now * SHOT, f = w.flares[now]
        if (now !== k) { k = now; began = reel.frames.length; holdHere() }
        if ('node' in f.at) {
          const n = c.spine[f.at.node]
          aya.broken = u > STEADY + FLY && u < STEADY + FLY + 0.06 && !canSee(GUN.x, GUN.y, n.x, n.y)
        } else if (f.home > 0 && f.home < 1 && !game.rewind) {
          const h = heart(), x = lerp(f.at.x, GUN.x, smooth(f.home)), y = lerp(f.at.y, GUN.y, smooth(f.home))
          if (dist(h.x, h.y, x, y) < 8 + 22 * c.size) undo('That one missed.', began, h)
        }
        yield
      }
      w.aimLine = null
      for (const d of hers) d.locked = false
      yield* play(aya, grief)
      loop(aya, cries)
      say('She was crying. I saw to her friend.')
      yield* mend(mim, mimDies, [0.76, 0.64], [0.62, 0.46])
      // She stops. Nothing is said about it.
      yield* play(aya, flinch)
      loop(aya, together); loop(mim, mimWaits)
      aya.knows = mim.knows = aya.watching = mim.watching = true
      mended = true
      yield* until(() => c.p.y > 616)
    }
  },
}

/** What Otto and the creature did to the galley between them. */
const wreckGalley = () => {
  const shelves: [Item, number, number, number][] = [['plate', 1814, 366, 1776], ['plate', 1838, 366, 1850], ['plate', 1862, 366, 1820], ['plate', 1886, 366, 1912], ['bowl', 1798, 392, 1764], ['mug', 1822, 392, 1838], ['bowl', 1846, 392, 1872], ['mug', 1868, 392, 1890], ['glass', 1888, 392, 1930],
    ['jar', 1726, 466, 1690], ['bottle', 1746, 466, 1726], ['mug', 1764, 466, 1748], ['plate', 1784, 466, 1800], ['glass', 1880, 466, 1896], ['pot', 1902, 466, 1944],
    ['bowl', 2130, 482, 2096], ['mug', 2170, 482, 2190], ['plate', 2222, 482, 2236], ['glass', 2262, 482, 2280], ['bottle', 2300, 482, 2330], ['frame', 2010, 474, 2032]]
  for (const [i, x, y, fx] of shelves) smash(i, x, y, fx, M)
  smash('player', 1984, 474, 1972, M)
  tip('chair', 2064, M, 2050, -1); tip('chair', 2386, M, 2398, 1); scratch(1950, 420, 0.3); scratch(1770, 340, -0.2)
}

// ---- 03:30 ---------------------------------------------------------------------------------

const lights: Chapter = {
  clock: at(3, 30), start: { x: 1184, y: 650, angle: 1.6, size: 0.64, stain: 0.46 }, bed: 'dark', power: 0,
  open: ['enginePanel', 'crateIn', 'crateOut', 'galleyFloor', 'galleyGrate', 'bunksGrate', 'boothDoor', 'bulkhead'], notForUs: ['aftHatchDown'],
  build() {
    const SPOT = 556
    const arrive = new Track(980, M, -1).opens('aftHatchDown').hold('stand', 0.4).climb(L).shuts('aftHatchDown').say("I'LL FIX IT.", 2.6).holding('torch').hold('torch', 1.2, { foreF: 78 }).walk(SPOT, 62, 'torch')
    const hears = new Track(SPOT, L, -1).holding('torch').hold('torch', 1.5).hold('listen', 1.6, { foreF: 84, armF: 34 }).say('KEEP HUMMING, AVA.', 2.6).hold('listen', 2.6, { foreF: 94, armF: 40, head: -10 })
    const listens = new Track(SPOT, L, -1).holding('torch').say('KEEP HUMMING, AVA.', 3.4).hold('torch', 1.6, { foreF: 106, head: -14, fear: 0.35 }).hold('torch', 1.3, { foreF: 72 }).turn(0.6, 'torch')
      .hold('torch', 1.5, { foreF: 112, head: -18, fear: 0.4 }).hold('torch', 1.4, { foreF: 76 }).turn(0.6, 'torch')
    const dies = taken(new Track(SPOT, L, -1).turn(0.35, 'torch').say("YOU'RE NOT AVA.", 2.2).hold('listen', 1.3, { head: -20, fear: 0.4 }), 552, 534, 'onFront', 0.72)
    const tut = person('TUT', dies)
    tut.broken = true; tut.t = dies.length
    const viv = person('VIV', new Track(2250, U, 1).hold('stand', 5)); viv.loop = true
    extra('AYA', 1119, 138, 'sleep'); extra('MIM', 1305, 214, 'sleep'); extra('OTTO', 1792, M, 'onFront'); extra('AVA', 2330, L, 'onBack', -1)

    drops([1160, 590, 'down'], [1118, 590, 'down'], [1070, 624, 'right'], [1040, 668, 'down'], [1090, L, 'up'], [1030, L, 'up'], [930, L, 'up'], [880, L, 'up'], [820, 712, 'down'], [762, 712, 'down'], [706, 712, 'down'],
      [740, L, 'up'], [700, L, 'up'], [668, L, 'up'], [470, 698, 'down'], [520, L, 'up'], [562, L, 'up'])
    // An hour from now this is somebody else's mess to clear up.
    wreckGalley()
    for (const t of w.things) if (t.kind !== 'drop') t.locked = true
    const plug = thing('coupling', 427, 650, 427, 650)
    plug.locked = true
    scratch(1130, 740, 0.3); scratch(500, 740, -0.4); tip('toolbox', 1166, 776, 1140, -1)
    game.gates.set('enginePanel', () => w.power >= 1)

    return function* () {
      const before = game.hums, job = mend(tut, dies, [0.64, 0.5], [0.46, 0.32])
      job.next()
      yield* wait(0.8)
      say("I can't see in the dark. I can hum in it.")
      callKey('hum', true)
      yield* until(() => game.hums > before || game.job!.held > 0)
      callKey('hum', false)
      yield* job
      const stood = w.time
      let told = false
      const gone = forget(tut)
      while (!gone.next().done) { if (!told && w.time - stood > 1.2) { told = true; say("Out of sight, they don't know me.") } yield }
      loop(tut, listens)
      game.shot = { x: 810, y: 675, h: 500, rate: 2 }
      yield* listenFor(tut, 5, ["He didn't remember me. I kept it that way.", "He was listening to me. I wasn't making a sound."])
      yield* play(tut, hears)
      game.shot = null
      yield* play(tut, arrive)
      tut.shown = false
      plug.locked = false
      game.job = { person: null, thing: plug, need: 0, secs: 2.2, held: 0, size: [0.5, 0.5], stain: [0.32, 0.32], finished: false }
      callKey('mend', true)
      yield* until(() => game.job!.finished)
      callKey('mend', false)
      game.job = null
      // Everything comes on.
      sfx('dark', { gain: 0.6, x: 427 })
      mark('lights')
      game.control = false
      game.shot = { x: 1650, y: 432, h: 1010, rate: 1.5 }
      const from = w.time
      yield* until(() => { w.power = clamp((w.time - from - 0.4) / 4.6); return w.power >= 1 })
      setBed('galley')
      say('I did the lights.')
      yield* wait(2.6)
      game.shot = { x: 1890, y: 430, h: 420, rate: 1.4 }
      yield* wait(3)
    }
  },
}

// ---- 02:20 ---------------------------------------------------------------------------------

const dishes: Chapter = {
  clock: at(2, 20), start: { x: 470, y: 660, angle: 0, size: 0.5, stain: 0.32 }, bed: 'galley', power: 1,
  open: ['enginePanel', 'crateIn', 'crateOut', 'galleyFloor', 'galleyGrate', 'bunksGrate', 'bridgeDoor', 'foreHatchUp', 'foreHatchDown'],
  build() {
    const SINK = 1800, UNDER = 1822
    const washing = new Track(SINK, M, 1).holding('plate').hold('wash', 1.2, { foreF: 74, armF: 30 }).hold('wash', 1.1, { foreF: 92, armF: 40, head: 26 }).hold('wash', 1.2, { foreF: 70, armF: 26, lean: 13 }).hold('wash', 1.1, { foreF: 90, armF: 36, head: 16 })
    // The humming starts. He turns the fan off to hear it better, which shuts the flap above his head.
    const hears = new Track(SINK, M, 1).holding('plate').hold('wash', 0.7).hold('listen', 0.7, { head: -8, armF: 30, foreF: 80 }).walk(1716, 82, 'carry')
      .hold('listen', 0.35, { armF: 120, foreF: 150 })
    const SWITCH = hears.length
    hears.hold('listen', 0.35, { armF: 116, foreF: 140 }).say('GO ON, AVA.', 2.4).walk(UNDER, 92, 'carry').hold('listen', 0.9, { head: -58, armF: 26, foreF: 78 })
    const stares = new Track(UNDER, M, 1).holding('plate').say('GO ON, AVA.', 3.2).hold('listen', 3, { head: -60, armF: 26, foreF: 78 }).hold('listen', 3, { head: -54, armF: 30, foreF: 84, lean: -6 })
    const dies = taken(new Track(UNDER, M, 1).holding('plate').say('STOP.', 1.7).hold('listen', 0.4, { head: -60 }).holding('none'), 1818, 1790, 'onFront', 0.62)
    const otto = person('OTTO', dies)
    otto.broken = true; otto.t = dies.length

    const mim = extra('MIM', 1305, 214, 'sleep')
    const mutter = new Track(1305, 214, 1).say('AYA, GIVE IT BACK.', 3).hold('sleep', 3.4, { shut: 0.6, smile: -0.4, armF: 60, foreF: 110 }).hold('sleep', 3.6)
    const warm = new Track(1305, 214, 1).hold('sleep', 4)
    loop(mim, mutter)
    extra('AYA', 1119, 138, 'sleep'); extra('TUT', 1305, 138, 'sleep'); extra('AVA', 2330, L, 'onBack', -1)
    // On the bridge, calling somebody who is not going to answer.
    const pacing = new Track(1822, U, 1).walk(2440, 74).say('AVA, COME IN.', 3).hold('stand', 3.4, { sight: 0, head: -8, armF: 96, foreF: 150 }).turn(0.5).walk(1822, 74).say('AVA, COME IN.', 2.6).hold('stand', 2.8, { sight: 0, armF: 96, foreF: 150 }).turn(0.5)
    const viv = person('VIV', pacing)
    loop(viv, pacing, 0.42)

    drops([1984, L, 'up'], [1962, M, 'up'], [1990, 474, 'up'], [1900, 466, 'up'], [1872, 466, 'up'], [1886, 392, 'up'], [1848, 366, 'up'], [1880, 310, 'down'], [1740, 310, 'down'], [1700, 310, 'down'], [1670, 330, 'up'],
      [1584, 360, 'right'], [1614, 400, 'up'], [1668, 463, 'up'], [1716, 466, 'up'], [1700, M, 'up'], [1746, M, 'up'])
    wreckGalley()
    thing('coupling', 427, 650, 427, 650).t = 0
    const blanket = thing('blanket', 1336, 212, 1452, U)
    smash('mug', 1428, 214, 1412, U); tip('toolbox', 1930, L, 1944, 1)
    w.covers = [{ x0: 1852, y0: 192, x1: 1958, y1: U }, { x0: 2078, y0: 192, x1: 2186, y1: U }, { x0: 2312, y0: 192, x1: 2420, y1: U }]
    game.gates.set('galleyGrate', () => fixed)
    let fixed = false
    game.link = () => {
      w.extractor = otto.track === washing ? 1 : otto.track === hears ? 1 - ramp(SWITCH, SWITCH + 0.6, otto.t) : 0
      setShut('damper', w.extractor < 0.5)
    }

    return function* () {
      const c = w.creature
      yield* until(() => c.p.y < 520 && c.p.x > 1590)
      say('Somebody had broken all the plates.')
      yield* mend(otto, dies, [0.5, 0.36], [0.32, 0.18])
      say('I like plates.')
      fixed = true
      yield* forget(otto)
      yield* until(() => c.p.y < 306)
      loop(otto, stares)
      game.shot = { x: 1760, y: 400, h: 430, rate: 2 }
      yield* listenFor(otto, 7)
      yield* play(otto, hears)
      game.shot = null
      loop(otto, washing)
      yield* until(() => blanket.t < 1 || c.p.x > 1690)
      if (blanket.t < 1) {
        say('She was cold. I had her blanket.')
        mark('blanket')
        yield* until(() => blanket.t <= 0 || c.p.x > 1690)
        loop(mim, warm)
      }
      yield* until(() => c.p.x > 1690)
      say("I kept out of her sight, so she wouldn't worry.")
      yield* until(() => c.p.y > 604)
    }
  },
}

// ---- 01:10 ---------------------------------------------------------------------------------

/** Ava finding it. Used in the garden, and again at the very end. */
const AVA_AT = 2322
export const avaTracks = () => {
  const search = new Track(2580, M, -1).holding('lamp').opens('foreHatchDown').hold('stand', 0.4).climb(L).say('WHERE ARE YOU?', 3).hold('carry', 1.4, { armF: 50, foreF: 80, head: 6 }).walk(2470, 48, 'carry', { armF: 54, foreF: 84, head: 14 })
    .hold('carry', 1.2, { armF: 62, foreF: 96, head: 22 }).say('WHERE ARE YOU?', 3).walk(AVA_AT + 10, 46, 'carry', { armF: 54, foreF: 84, head: 18 })
  const finds = new Track(AVA_AT + 10, L, -1).holding('lamp').hold('carry', 0.7, { armF: 54, foreF: 84, head: 26 }).say('THERE YOU ARE.', 2.6).hold('stand', 0.7, { head: 28, smile: 0.8 }).holding('none').hold('kneel', 0.9, { x: AVA_AT, smile: 1 }).hold('offer', 0.8)
  const offers = new Track(AVA_AT, L, -1).hold('offer', 2, { armF: 60 }).hold('offer', 2, { armF: 66, head: 18 })
  const dies = new Track(AVA_AT, L, -1).hold('offer', 0.3).say('OW. GENTLY.', 2.2).hold('offer', 0.9).hold('offer', 0.5, { fear: 0.5, smile: 0 }).sound('swell', 0.8).hold('dangle', 0.7, { lift: 20, fear: 0.4, smile: 0, x: AVA_AT + 4 })
    .hold('arch', 0.8, { lift: 34, wound: 1, fear: 0.3 }).hold('limp', 0.6, { lift: 22, wound: 1 }).hold('onBack', 0.6, { x: AVA_AT + 12, pool: 0.1 }).sound('thud', 0.4).hold('onBack', 0.9)
  return { search, finds, offers, dies }
}
export const plantGarden = () => {
  for (let i = 0; i < 74; i++) {
    const x = 2090 + i * 11.6 + hash(i * 3) * 7
    if (x > 2632 && x < 2776) continue
    thing('flower', x, x < 2272 || x > 2300 && x < 2534 || x > 2790 ? 800 : 822, x, 820)
  }
  smash('lantern', 2350, 797, 2372, L)
}

export const gardenCovers = [{ x0: 2090, y0: 664, x1: 2222, y1: 806 }, { x0: 2420, y0: 676, x1: 2532, y1: 806 }, { x0: 2808, y0: 660, x1: 2944, y1: 806 }]

const garden: Chapter = {
  clock: at(1, 10), start: { x: 2580, y: 612, angle: 1.6, size: 0.36, stain: 0.18 }, bed: 'garden', power: 1,
  open: ['foreHatchDown', 'gardenGrate', 'messGrate'],
  build() {
    const { search, finds, offers, dies } = avaTracks()
    const ava = person('AVA', dies)
    ava.broken = true; ava.t = dies.length
    plantGarden()
    drops([2550, 566, 'right'], [2628, 590, 'down'], [2682, 590, 'down'], [2744, 590, 'down'], [2812, 590, 'down'], [2874, 590, 'down'], [2960, 660, 'left'], [2960, 728, 'left'], [2914, 797, 'up'], [2852, 797, 'up'], [2790, L, 'up'],
      [2706, 804, 'up'], [2620, L, 'up'], [2540, L, 'up'], [2478, 797, 'up'], [2426, 797, 'up'], [2380, 797, 'up'])
    smash('pot', 2190, 800, 2182, L); tip('stool', 2790, L, 2806, 1)
    w.covers = gardenCovers
    let gone = false
    game.gates.set('gardenGrate', () => gone)
    return function* () {
      const c = w.creature
      // The hatch is Ava's from here on.
      yield* until(() => c.p.y > 640)
      bar('foreHatchDown', true)
      yield* mend(ava, dies, [0.36, 0.2], [0.18, 0], 17, 5)
      loop(ava, offers)
      say('This one was quiet. She was holding out her hand.')
      const stood = w.time
      let told = false
      const hide = forget(ava)
      while (!hide.next().done) { if (!told && w.time - stood > 6) { told = true; say("Out of sight, they don't know me.") } yield }
      // Show who it is hiding from, and the way out.
      game.shot = { x: 2520, y: 700, h: 560, rate: 1.2 }
      ava.watching = true
      yield* play(ava, finds)
      ava.watching = false
      yield* play(ava, search)
      game.shot = null
      ava.shown = false
      gone = true
      yield* wait(0.6)
      say('Everyone was well.')
      yield* until(() => c.p.y < 565)
    }
  },
}

// ---- 00:00 ---------------------------------------------------------------------------------

const pearl: Chapter = {
  clock: at(0, 0), start: { x: 2040, y: 561, angle: Math.PI, size: 0.2, stain: 0 }, bed: 'dance', power: 1,
  open: ['messGrate', 'foreDoor', 'seedsGrate'], notForUs: ['seedsDoor'],
  build() {
    w.party = 1
    // Couples dance: a step, a step, a turn. Now and then somebody checks their feet.
    const dancer = (name: Name, x: number, face: 1 | -1, phase: number, look: number, line?: string) => {
      const t = new Track(x, M, face).feel({ smile: 1 }), beat = 0.51, hold: Partial<Shape> = { armF: 74, foreF: 92, armB: 60, foreB: 98, sight: 0.42 }
      for (let k = 0; k < 6; k++) {
        const down = k === look
        if (down && line) t.say(line, 2.4)
        t.hold('stand', beat * 1.5, { ...hold, x: x + (k % 2 ? -11 : 11), hip: 45, legF: 14, legB: -12, ...(down ? { head: 52, sight: 0.5 } : {}) })
          .hold('stand', beat * 1.5, { ...hold, x: x + (k % 2 ? 9 : -9), hip: 47, legF: -6, shinF: -14, legB: 9, ...(down ? { head: 54, sight: 0.5 } : {}) })
      }
      const p = person(name, t)
      loop(p, t, phase)
      return p
    }
    dancer('VIV', 2098, 1, 0.9, 1); dancer('TUT', 2140, -1, 0.9, 4)
    dancer('OTTO', 2222, 1, 0.55, 3); dancer('MIM', 2268, -1, 0.55, 0, 'THAT YOU, TUT?')
    dancer('AYA', 2350, 1, 0.2, 5, 'AVA TOOK TWO.'); const ava = dancer('AVA', 2394, -1, 0.2, 2)

    const REACH = 3012
    const enters = new Track(2706, M, 1).holding('cake').opens('seedsDoor').hold('stand', 0.3).walk(REACH - 8, 70, 'carry').holding('none').hold('sit', 1, { x: REACH, smile: 0.8 })
    const lean: Partial<Shape> = { lean: 26, head: 34, armF: 58, foreF: 84, armB: 40, foreB: 82, smile: 1 }
    const sings = new Track(REACH, M, 1).hold('sit', 4.4, lean).say('YOUR TURN.', 2.4).hold('sit', 1.4, { ...lean, head: 26 })
    const waits = new Track(REACH, M, 1).hold('sit', 2.5, { ...lean, head: 20 }).hold('sit', 2.5, { ...lean, head: 24, lean: 28 })
    const glad = new Track(REACH, M, 1).hold('sit', 3.4, { ...lean, head: 18 })
    const leaves = new Track(REACH, M, 1).hold('sit', 0.8, { smile: 1 }).hold('stand', 0.7, { smile: 1 }).turn(0.5).walk(2712, 72).shuts('seedsDoor').hold('stand', 0.3)
    // The second slice, for whoever is in there.
    thing('smash', 3052, 470, 3052, 470, 0, 'slice').t = 0
    w.pearl = 0
    return function* () {
      const c = w.creature
      yield* until(() => c.p.x > 2735)
      setBed('quiet')
      // The dance is over; or rather, it has not begun.
      for (const p of w.people) p.shown = false
      const bed = w.pearlAt
      yield* until(() => dist(c.p.x, c.p.y, bed.x, bed.y) < 60)
      say('It fit.')
      callKey('mend', true)
      let held = 0, last = w.time
      yield* until(() => {
        const dt = w.time - last; last = w.time
        const near = dist(c.p.x, c.p.y, bed.x, bed.y) < 60
        held = clamp(held + (game.input.mend && near ? dt : -dt), 0, 1.8)
        if (held > 0) { c.p.x = lerp(c.p.x, bed.x, dt * 4); c.p.y = lerp(c.p.y, bed.y, dt * 4); c.v = { x: 0, y: 0 } }
        c.curl = held / 1.8
        return held >= 1.8
      })
      callKey('mend', false)
      game.control = false
      mark('curl')
      const shut = w.time
      yield* until(() => { w.pearl = clamp((w.time - shut) / 1.1); return w.pearl >= 1 })
      w.creatureShown = false
      game.shot = { x: 3020, y: 420, h: 250, rate: 1.6 }
      ava.shown = true; ava.knows = true
      yield* play(ava, leaves)
      yield* play(ava, glad)
      loop(ava, waits)
      say('She looked at me, and nothing broke.')
      // Read forwards, she opens and it answers.
      humFrom.last = ANSWER - 1
      game.control = true
      yield* listenFor(ava, 4)
      game.control = false
      yield* until(() => !game.tune)
      const singing = play(ava, sings)
      singing.next()
      yield* until(() => ava.t < 4.4)
      startTune('AVA', ANSWER - 1, NOTES.length, () => ({ x: REACH, y: 430 }))
      yield* singing
      humFrom.last = NOTES.length
      yield* play(ava, enters)
      ava.shown = false
      yield* wait(0.4)
    }
  },
}

export const chapters: Chapter[] = [heating, flares, lights, dishes, garden, pearl]

/** Sets the stage for a chapter without starting it. The tape uses this too. */
export const stage = (n: number, fresh: boolean) => {
  const ch = chapters[n]
  clearStage(ch.clock, ch.power, ch.open)
  w.chapter = n
  for (const id of ch.notForUs ?? []) bar(id, true)
  if (fresh) setCreature(ch.start)
  return ch.build()
}

export const clearStage = (clock: number, power: number, open: GapId[]) => {
  Track.all.length = 0
  Object.assign(w, { clock, power, people: [], things: [], flares: [], covers: [], rings: [], aimLine: null, crack: null, fire: 0, lever: 0, heard: 0, party: 0, pearl: -1, extractor: 0, hidden: false, creatureShown: true, embrace: 0, pearlAt: { x: 3080, y: 449 } })
  Object.assign(game, { job: null, tune: null, link: null, shot: null, rewind: null, exposure: 0, grace: 1 })
  game.gates.clear()
  for (const id of gapIds) { if (isBarred(id)) bar(id, false); setShut(id, !open.includes(id)); w.gaps[id] = open.includes(id) ? 1 : 0 }
  Object.assign(w.creature, { burn: 0, curl: 0, low: 0, hum: 0, carried: 0, grip: null })
}

export const setCreature = (s: Chapter['start']) => {
  Object.assign(w.creature, { size: s.size, stain: s.stain })
  place(w.creature, s.x, s.y, s.angle)
  game.camera = { x: s.x, y: s.y, h: 240 + 420 * s.size }
}

/** Everything from chapter `first` until the shell closes. `ended` is told as each chapter is done. */
export function* playThrough(first: number, ended: (n: number) => void): Beat {
  setTimeDirection(-1)
  game.dir = -1
  for (let n = first; n < chapters.length; n++) {
    let script: () => Beat = () => until(() => true)
    const enter = () => { script = stage(n, n === first); clearReel(); setBed(chapters[n].bed) }
    if (n === first) { enter(); game.fadeTo = 1; game.fadeRate = 0.7; game.control = n > 0 }
    else yield* hourBefore(chapters[n - 1].clock, chapters[n].clock, enter)
    yield* script()
    // The hole behind it is about to close for good: no turning back while the last words are read.
    game.control = false
    yield* until(() => !captionBusy() || n === 2)
    ended(n)
  }
  game.fadeTo = 0; game.fadeRate = 0.8
  yield* wait(1.4)
}
