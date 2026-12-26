// The tape. Pieces of the player's own recording, chosen when each chapter ends and shown in the order people lived them.
import { MEADOW } from './draw/meadow.ts'
import type { Camera } from './draw/scene.ts'
import { clamp, dist } from './math.ts'
import { RATE, reel, unpack } from './record.ts'
import type { Frame, Heard } from './record.ts'
import { game } from './rules.ts'
import { hearFrom, note, sfx } from './sound.ts'
import type { SoundName } from './sound.ts'
import { stage, wait } from './story.ts'
import type { Beat } from './story.ts'
import { clockText, say } from './ui.ts'
import { world as w } from './world.ts'

/** One continuous piece of recording. Frames are kept in play order and thinned to what the tape will show. */
type Clip = { chapter: number; camera: Camera; label: string; frames: Frame[]; heard: Heard[] }
type Clips = Partial<Record<ShotName, Clip>>

const FPS = 12
/** The cut, in human order. `line` is one of the creature's own captions, coming back. */
const order = [
  ['theft'], ['sings'], ['opens'], ['dance'], ['search'], ['hand'], ['drips'], ['radio'], ['blanket'], ['humming'], ['stare'],
  ['plates', 'I like plates.'], ['lights', 'I did the lights.'], ['keep'], ['notava'], ['getup', 'She was crying. I saw to her friend.'], ['flares'], ['stand'], ['lever'], ['warm', 'She did that for me.'],
] as const satisfies readonly (readonly [string, string?])[]
type ShotName = (typeof order)[number][0]

let clips: Clips = {}
export const haveTape = () => order.filter(([n]) => clips[n]).length > 12

/** Keeps the frames from `from` to `to` seconds of play, seen from a fixed camera. `speed` 2 is twice as fast as life. */
const keep = (name: ShotName, label: string, camera: Camera, from: number, to: number, speed = 1) => {
  const a = Math.max(0, Math.round(from * RATE)), b = Math.min(reel.frames.length - 1, Math.round(to * RATE)), gap = Math.max(1, Math.round((RATE / FPS) * speed))
  if (b - a < gap * 3) return
  const frames: Frame[] = []
  for (let i = a; i <= b; i += gap) frames.push(reel.frames[i].map(v => Math.round(v * 100) / 100))
  const heard = reel.heard.map(h => ({ ...h, at: (h.at - a) / gap, length: (h.length * RATE) / gap })).filter(h => h.at + h.length > 0 && h.at + h.length < frames.length + 1)
  clips[name] = { chapter: w.chapter, camera, label, frames, heard }
}

const when = (name: string, which: 'first' | 'last' = 'last') => { const m = reel.marks.filter(x => x.name === name); return m.length ? m[which === 'last' ? m.length - 1 : 0].at / RATE : null }
/** Seconds into the chapter when something recorded is at its smallest. */
const best = (score: () => number) => {
  let low = Infinity, found = 0
  for (let i = 0; i < reel.frames.length; i += 6) { unpack(reel.frames[i]); const s = score(); if (s < low) { low = s; found = i / RATE } }
  return { at: found, low }
}
/** Restores the last frame after looking around in the recording. */
const peek = <T>(look: () => T): T => { const out = look(); unpack(reel.frames[reel.frames.length - 1]); return out }
const middle = (x0: number, x1: number, floor: number, h = 270): Camera => ({ x: (x0 + x1) / 2, y: floor - h * 0.42, h })

/** Called as each chapter ends, while its recording is still in memory. */
export const cutChapter = (n: number) => {
  const person = (name: string) => w.people.find(p => p.name === name)!
  // The first one: later marks in the same chapter are for somebody, or something, else.
  const mended = when('mended', 'first') ?? 0
  if (n === 0) peek(() => {
    const up = best(() => Math.abs(w.lever - 0.02)).at, cam = middle(60, 660, 530, 356)
    keep('warm', 'STOVE', cam, 0.8, Math.min(3.4, up), 1)
    keep('lever', 'STOVE', { x: 392, y: 452, h: 200 }, up - 1.4, up + 3.1)
    // Her last stand, up to the moment it reaches her.
    keep('stand', 'STOVE', cam, mended - 0.9, mended + 3.2)
  })
  if (n === 1) peek(() => {
    const cam = middle(1104, 1560, 530, 288)
    keep('flares', 'SICK BAY', cam, mended + 0.4, mended + 15.2, 2.2)
    const kneel = best(() => { const p = person('AYA'), s = p.track.at(p.t); return s.say === 'MIM. GET UP.' ? 1 - s.said : 9 }).at
    keep('getup', 'SICK BAY', cam, kneel - 2.2, kneel + 1.6)
  })
  if (n === 2) peek(() => {
    const hum = when('heard') ?? 0, cam = middle(400, 900, 830, 300), on = when('lights')
    keep('notava', 'ENGINE', cam, mended - 1.6, mended + 0.35)
    keep('keep', 'ENGINE', cam, hum - 2.4, hum + 2.6)
    if (on !== null) keep('lights', 'ALL DECKS', { x: 1650, y: 432, h: 1010 }, on, on + 5.2)
  })
  if (n === 3) peek(() => {
    const cam = middle(1610, 1990, 530, 272), hum = when('heard') ?? 0, back = when('blanket')
    keep('plates', 'GALLEY', cam, mended - 5.6, mended + 0.4)
    keep('stare', 'GALLEY', cam, mended + 0.6, mended + 2.8)
    keep('humming', 'GALLEY', cam, hum - 1.2, hum + 6.6)
    if (back !== null) keep('blanket', 'BUNKS', middle(1200, 1500, 250, 232), back - 0.6, back + 2.4)
    const close = best(() => { const p = person('VIV'), s = p.track.at(p.t); return w.creature.p.y < 260 && w.creature.p.x > 1720 && w.creature.p.x < 2520 && (w.creature.p.x - s.x) * s.face < 0 ? dist(w.creature.p.x, w.creature.p.y, s.x, 170) : 9999 })
    if (close.low < 400) { unpack(reel.frames[Math.round(close.at * RATE)]); const x = clamp(w.creature.p.x, 1900, 2440); keep('radio', 'BRIDGE', { x, y: 150, h: 250 }, close.at - 1.6, close.at + 2.2) }
  })
  if (n === 4) peek(() => {
    const cam = middle(2130, 2440, 830, 262)
    keep('hand', 'GARDEN', cam, mended + 0.1, mended + 3.7)
    const found = best(() => { const p = person('AVA'), s = p.track.at(p.t); return s.say === 'THERE YOU ARE.' ? 1 - s.said : 9 }).at
    keep('search', 'GARDEN', { ...cam, x: cam.x + 70 }, found + 0.9, found + 5.4)
    // The stretch where most drops were gathered: on the tape, where most of them fall.
    const drops = reel.marks.filter(m => m.name === 'drop').map(m => m.at / RATE)
    const count = (t: number) => drops.filter(d => d >= t && d < t + 5).length
    const from = drops.reduce((a, b) => (count(b) > count(a) ? b : a), drops[0] ?? 0)
    unpack(reel.frames[clamp(Math.round((from + 2.5) * RATE), 0, reel.frames.length - 1)])
    keep('drips', 'GARDEN', { x: clamp(w.creature.p.x, 2330, 2720), y: 712, h: 262 }, from - 0.4, from + 5)
  })
  if (n === 5) peek(() => {
    const crossing = best(() => Math.abs(w.creature.p.x - 2240) + (w.creature.p.y < 540 ? 0 : 999)).at, answer = when('heard'), curl = when('curl')
    keep('dance', 'MESS', middle(2040, 2450, 530, 262), crossing - 3, crossing + 3)
    if (curl !== null) keep('opens', 'SEEDS', middle(2960, 3200, 530, 212), curl - 1, curl + 1.5)
    if (answer !== null) keep('sings', 'SEEDS', middle(2960, 3200, 530, 212), answer - 0.2, answer + 10.6)
  })
}
/** The meadow is not a chapter, but its recording is the first thing on the tape. */
export const cutMeadow = (seconds: number) => keep('theft', 'FIELD', MEADOW.view, 0, seconds, 1.25)

/** Recordings only make sense to the build that made them: change this when the stage or the frame layout changes. */
const KEY = 'lived-2'
type Save = { next: number; done: boolean; clips: Clips }
export const load = (): Save => {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Save | null
    if (s) { clips = s.clips; return s }
  } catch { /* An unreadable save is the same as none. */ }
  return { next: 0, done: false, clips: {} }
}
export const save = (next: number, done: boolean) => {
  try { localStorage.setItem(KEY, JSON.stringify({ next, done, clips } satisfies Save)) } catch { /* Storage can be full or forbidden; the game goes on without it. */ }
}
export const forgetTape = () => { clips = {} }

export const tape = { stamp: null as { left: string; right: string } | null, noise: 0 }

/** Plays the whole tape. `scene` puts the right set behind each clip. */
export function* playTape(meadow: () => void): Beat {
  game.playing = false
  game.look = 'seen'
  for (const [name, line] of order as readonly (readonly [ShotName, string?])[]) {
    const clip = clips[name]
    if (!clip) continue
    if (name === 'theft') meadow()
    else stage(clip.chapter, false)
    // On the tape nothing is waiting its turn: all of it is wet.
    for (const t of w.things) t.locked = false
    game.camera = { ...clip.camera }
    hearFrom(clip.camera.x, clip.camera.h * 1.2)
    sfx('hiss', { gain: 0.3 })
    tape.noise = 1
    const began = w.time
    let k = clip.frames.length
    const last = clip.frames.length - 1
    if (line) say(line)
    while (k > 0) {
      const now = Math.max(0, last - Math.floor((w.time - began) * FPS))
      if (now !== k) {
        // A sound that was still ringing at this point in play is only now beginning.
        for (const h of clip.heard) { const starts = h.at + h.length; if (starts <= k && starts > now || k > last && starts > last && starts <= last + 1) hear(h) }
        k = now
        unpack(clip.frames[k])
        tape.stamp = { left: `● ${clip.label}`, right: name === 'theft' ? '15:55:51' : `${clockText(w.clock)}:${String(Math.floor(((w.clock % 60) + 60) % 60)).padStart(2, '0')}` }
      }
      tape.noise = Math.max(0, 1 - (w.time - began) * 7)
      if (w.time - began > clip.frames.length / FPS) break
      yield
    }
    // Hold on the open arms, and on the open hand.
    if (name === 'theft') yield* wait(1.2)
  }
  tape.stamp = null
  tape.noise = 0
  game.playing = true
  game.look = 'self'
}

const hear = (h: Heard) => {
  const [voice, index] = h.name.split(':')
  if (index !== undefined) note(+index, voice as 'drop' | 'hum' | 'voice', h.x)
  else sfx(h.name as SoundName, { x: h.x, gain: h.gain, rate: h.rate })
}
