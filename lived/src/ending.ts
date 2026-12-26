// Home, the tape, and one more time the other way.
import { settle } from './creature.ts'
import { Track, joints, names } from './crew.ts'
import { MEADOW } from './draw/meadow.ts'
import { clamp, lerp, smooth } from './math.ts'
import { clearReel } from './record.ts'
import { game, humFrom, jobNear, startTune } from './rules.ts'
import { L, M } from './ship.ts'
import { setBed, setTimeDirection, sfx } from './sound.ts'
import { at, avaTracks, clearStage, gardenCovers, loop, person, plantGarden, play, setCreature, until, wait } from './story.ts'
import type { Beat } from './story.ts'
import { cutMeadow, playTape } from './tape.ts'
import { ANSWER } from './tune.ts'
import { callKey, hideList, hush, revealRow, say, turnGlass, writeList } from './ui.ts'
import { world as w } from './world.ts'

/** Two people walk up to someone asleep in a field, and take what she is holding. */
const meadow = () => {
  clearStage(-2 * 86400, 1, [])
  const { x, y } = MEADOW.cradle, PATH = 696
  const takes = new Track(6540, PATH, -1).walk(x + 46, 84, 'stand', { smile: 0.5 }).say("CAREFUL. IT'S WARM.", 3).hold('kneel', 1.3, { head: 30, armF: 48, foreF: 66, smile: 0.6 }).hold('kneel', 0.9, { head: 26, armF: 40, foreF: 86, smile: 1 })
    .hold('carry', 0.8, { smile: 1 }).turn(0.5, 'carry').walk(6540, 78, 'carry', { smile: 1 })
  const LIFT = (6540 - x - 46) / 84 + 1.4
  const follows = new Track(6590, PATH + 14, -1).walk(x + 128, 84).hold('stand', 3.4, { head: 14 }).turn(0.5).walk(6590, 86)
  const ava = person('AVA', takes), viv = person('VIV', follows)
  w.creatureShown = false
  w.pearl = 1
  const seat = () => {
    if (ava.t < LIFT) { w.pearlAt = { x, y }; return }
    const j = joints(ava.track.at(ava.t)), u = smooth((ava.t - LIFT) / 0.5)
    w.pearlAt = { x: lerp(x, (j.handF.x + j.handB.x) / 2 + 2, u), y: lerp(y, (j.handF.y + j.handB.y) / 2 - 7, u) }
  }
  game.link = seat
  return { ava, viv, takes, follows, LIFT }
}

export function* homecoming(): Beat {
  const { ava, viv, takes, follows, LIFT } = meadow()
  clearReel()
  setBed('meadow')
  game.control = false
  game.shot = { ...MEADOW.view, rate: 9 }
  game.camera = { ...game.shot }
  ava.t = takes.length; viv.t = follows.length
  ava.broken = viv.broken = true
  game.fadeTo = 1; game.fadeRate = 0.5
  yield* wait(3.6)
  ava.broken = viv.broken = false
  say('They carried me. They were so careful.')
  yield* until(() => ava.t < LIFT)
  sfx('cloth', { gain: 0.3, x: MEADOW.x })
  yield* until(() => ava.t <= 0)
  cutMeadow(3.6 + (takes.length - LIFT) + 3.4)
  clearReel(false)
  yield* wait(0.8)
  say("My mother's arms were open.")
  const from = w.time
  yield* until(() => { w.embrace = clamp((w.time - from - 0.8) / 4); return w.embrace >= 1 })
  yield* wait(2.6)
  game.fadeTo = 0; game.fadeRate = 0.4
  yield* wait(3)
}

const CREW = [...names]

function* roll(rows: readonly string[], verdict: string | null): Beat {
  writeList(rows, verdict)
  yield* wait(0.8)
  for (let i = 0; i < rows.length + (verdict ? 1 : 0); i++) { revealRow(i); sfx('stamp', { gain: i === rows.length ? 0.6 : 0.22, plain: true, rate: i === rows.length ? 0.75 : 1 }); yield* wait(i === rows.length - 1 ? 1.1 : 0.42) }
}

/** The list, the footage, and the back of the list. */
export function* theTape(): Beat {
  hush()
  game.fade = game.fadeTo = 0
  yield* roll(CREW, 'LIVED')
  setBed('none')
  yield* wait(4)
  hideList()
  setTimeDirection(1)
  setBed('tape')
  game.fade = game.fadeTo = 1
  yield* playTape(() => { meadow() })
  // White, and then nothing.
  game.fade = game.fadeTo = 0
  hush()
  setBed('none')
  yield* wait(2.4)
  writeList(CREW, 'LIVED')
  for (let i = 0; i <= CREW.length; i++) revealRow(i)
  yield* wait(3.4)
  turnGlass()
  sfx('swell', { gain: 0.3, plain: true })
  yield* wait(7)
  hideList()
  yield* wait(1.2)
}

/** Ten past one, with time running the way people know it. Returns true if she lived. */
function* tenPastOne(retry: boolean): Generator<void, boolean, void> {
  clearStage(at(1, 10), 1, [])
  setTimeDirection(1)
  game.dir = 1
  const tracks = avaTracks()
  const asks = new Track(2322, L, -1).say('YOUR TURN.', 2.4).hold('offer', 2.6, { armF: 62 })
  const knows = new Track(2322, L, -1).say("IT'S YOU.", 2.8).hold('offer', 3, { smile: 1, head: 24, armF: 50, foreF: 62 })
  const leaves = new Track(2322, L, -1).say('COME ON, HAVAH.', 2.4).hold('offer', 1.6, { smile: 1, armF: 44, foreF: 58, head: 26 }).hold('carry', 1.2, { smile: 1, armF: 40, foreF: 104, head: 20 }).turn(0.7, 'carry').walk(2580, 52, 'carry', { smile: 1, armF: 40, foreF: 104, head: 16 }).opens('foreHatchDown').climb(M)
  const ava = person('AVA', tracks.finds)
  plantGarden()
  // Everything is whole, and only the flowers can be trodden on.
  for (const t of w.things) { t.t = 0; t.locked = t.kind !== 'flower' }
  w.covers = gardenCovers
  setCreature({ x: 2212, y: 786, angle: 0.1, size: 0.2, stain: 0 })
  game.mendReady = false
  humFrom.first = ANSWER
  setBed('garden')
  game.fadeTo = 1; game.fadeRate = 0.7
  game.control = true
  ava.knows = true
  if (retry) say('She held out her hand.')
  else {
    Object.assign(ava, { track: tracks.search, t: tracks.search.length - 4.4 })
    yield* until(() => ava.t >= tracks.search.length)
  }
  Object.assign(ava, { track: tracks.finds, t: retry ? 3 : 0, watching: true })

  const before = game.hums
  let sung = 0, from = w.time, told = false, ended = false
  type Phase = 'arrives' | 'offers' | 'sings' | 'asks' | 'waits'
  let phase: Phase = 'arrives'
  const enter = (p: Phase) => { phase = p; from = w.time }
  while (!ended) {
    const job = game.job
    // Holding on is always possible. Letting go always undoes it.
    if (!job && phase !== 'arrives' && game.input.mend && game.mendReady && w.creatureShown) {
      const start = { person: ava, thing: null, need: 17, secs: 6, held: 0, size: [0.2, 0.36], stain: [0, 0.18], finished: false } as const
      Object.assign(ava, { track: tracks.dies, t: 0, broken: true, listening: false, loop: false })
      game.job = { ...start }
      if (!jobNear(game.job)) { game.job = null; loop(ava, tracks.offers, 0) } else { game.tune = null; game.humDue = false; hush() }
    } else if (job) {
      if (job.finished) {
        game.job = null
        game.fade = game.fadeTo = 0
        game.control = false
        setBed('none'); hush(); callKey('mend', false); callKey('hum', false)
        yield* wait(4.5)
        return false
      }
      if (job.held <= 0 && !game.input.mend) { game.job = null; loop(ava, tracks.offers, 0); enter('offers') }
    } else if (game.hums > before && !game.tune) {
      ended = true
    } else if (game.tune?.by === 'creature') {
      ava.listening = false
    } else if (phase === 'arrives') {
      if (ava.t >= tracks.finds.length) { loop(ava, tracks.offers, 0); enter('offers') }
    } else if (phase === 'offers') {
      if (w.time - from > (sung ? 5 : 2.2)) { startTune('AVA', 0, ANSWER, () => ({ x: 2322, y: L - 80 })); sung++; enter('sings') }
    } else if (phase === 'sings') {
      if (!game.tune) { Object.assign(ava, { track: asks, t: 0, loop: false }); enter('asks') }
    } else if (phase === 'asks') {
      if (ava.t >= asks.length) { loop(ava, tracks.offers, 0); ava.listening = true; enter('waits') }
    } else if (phase === 'waits') {
      if (!told) { told = true; say('I knew what to do.'); callKey('mend', true) }
      if (retry || sung > 1) callKey('hum', true)
      if (w.time - from > 8) { ava.listening = false; enter('offers') }
    }
    yield
  }
  callKey('mend', false); callKey('hum', false)
  ava.listening = false
  game.control = false
  yield* play(ava, knows)
  // Up into her hand, and away, forwards.
  const c = w.creature
  const seat = () => { const j = joints(ava.track.at(ava.t)); return { x: j.handF.x - ava.track.at(ava.t).face * -2, y: j.handF.y - 5 } }
  Object.assign(ava, { track: leaves, t: 0, loop: false, broken: false, watching: false })
  let said = false
  const start = { ...c.p }, began = w.time
  game.shot = null
  while (ava.t < leaves.length) {
    const u = smooth((w.time - began) / 1.5), s = seat()
    c.p = { x: lerp(start.x, s.x, u), y: lerp(start.y, s.y, u) - Math.sin(u * Math.PI) * 8 }
    c.v = { x: 0, y: 0 }
    c.low = u; c.curl = 0.42 * u
    settle(c, 1 / 60)
    game.shot = { x: ava.track.at(ava.t).x + 30, y: L - 92, h: 300, rate: 1.4 }
    if (ava.t > 4.4 && !said) { said = true; say('She remembered me.') }
    if (ava.t > leaves.length - 2.2) { game.fadeTo = 0; game.fadeRate = 0.45 }
    yield
  }
  return true
}

export function* theOtherWay(): Beat {
  let retry = false
  for (;;) {
    const lived: boolean = yield* tenPastOne(retry)
    if (lived) break
    retry = true
  }
  yield* wait(3.2)
  hush()
  setBed('none')
  yield* roll([...CREW, 'HAVAH'], null)
  yield* wait(2.4)
  turnGlass()
  yield* wait(6)
  hideList()
  humFrom.first = 0
  yield* wait(1)
}
