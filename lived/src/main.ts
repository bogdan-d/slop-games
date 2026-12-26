import './style.css'
import { createScene } from './draw/scene.ts'
import type { View } from './draw/scene.ts'
import { homecoming, theOtherWay, theTape } from './ending.ts'
import { listenForInput, readInput } from './input.ts'
import type { Input } from './input.ts'
import { clamp } from './math.ts'
import { clearReel, reel } from './record.ts'
import { game, jobNear, step } from './rules.ts'
import { pushOut } from './ship.ts'
import { hearFrom, overhear, pauseSound, setBed, toggleMute, wakeSound } from './sound.ts'
import { chapters, playThrough, stage } from './story.ts'
import type { Beat } from './story.ts'
import { cutChapter, forgetTape, haveTape, load, save, tape } from './tape.ts'
import { apologise, clockText, parts, setDots, setMenu, showKeys, showTitle, stepCaptions } from './ui.ts'
import { world as w } from './world.ts'

const scene = (() => {
  try { return createScene(parts.view) } catch (e) { apologise('This game needs WebGL 2, and this browser does not offer it.'); throw e }
})()
listenForInput(parts.stage, parts.mend, parts.hum)
overhear((name, o, length) => { if (reel.on) reel.heard.push({ at: reel.frames.length, name, ...o, length }) })

let titled = true, paused = false

/** `?test` leaves the clock and the controls to whoever is testing. */
const tests: { drive?: () => Input } | null = new URLSearchParams(location.search).has('test') ? {} : null
if (tests) Object.assign(window, { lived: Object.assign(tests, { game, w, reel, pushOut, begin: (n: number) => begin(n), tick: (dt: number) => tick(dt), draw: () => scene(w, view()) }) })

/** After the chapters come the walk home and then the tape; saves count them as two more. */
const HOME = chapters.length

/** The whole thing, from `first` to the last card. */
function* everything(first: number): Beat {
  if (first < HOME) yield* playThrough(first, n => { cutChapter(n); save(n + 1, false) })
  if (first <= HOME) { yield* homecoming(); save(HOME + 1, false) }
  yield* theTape()
  yield* theOtherWay()
  save(0, true)
  title()
}

const begin = (first: number) => {
  wakeSound()
  if (first === 0) forgetTape()
  titled = false
  showTitle(false)
  game.shot = null
  game.fade = 0
  game.script = everything(first)
}

const title = () => {
  const saved = load()
  titled = true
  // The ship as it will be found: drifting, dark, one window lit by fire.
  stage(0, true)
  clearReel(false)
  game.link = null
  Object.assign(game, { script: null, control: false, dir: -1, playing: true, look: 'self', fade: 0, fadeTo: 1, fadeRate: 0.5 })
  w.fire = 1
  w.creatureShown = false
  game.camera = { x: 1660, y: 560, h: 2050 }
  game.shot = { ...game.camera, rate: 1 }
  setBed('title')
  setMenu([
    ...(saved.next > 0 && !saved.done ? [[saved.next < HOME ? `Go on from ${clockText(chapters[saved.next].clock)}` : 'Go on', () => begin(saved.next)] as [string, () => void]] : []),
    [saved.next > 0 || saved.done ? 'Begin again' : 'Begin', () => begin(0)],
    ...(saved.done && haveTape() ? [['The tape', () => begin(HOME + 1)] as [string, () => void]] : []),
  ])
  showTitle(true)
}

/** Browsers allow no sound before the first key or click, and a gamepad does not count. */
const gesture = () => { wakeSound(); if (titled) setBed('title') }

const pause = (on: boolean) => {
  paused = on && !titled
  parts.pause.classList.toggle('on', paused)
  pauseSound(paused)
}
addEventListener('keydown', e => {
  if (e.code === 'KeyM' && !e.repeat) toggleMute()
  if (e.code === 'Escape') pause(!paused)
  else if (paused && e.code !== 'KeyM') pause(false)
  else if (!paused) gesture()
})
addEventListener('pointerdown', () => { if (paused) pause(false); gesture() })
addEventListener('blur', () => pause(true))

const view = (): View => ({
  camera: game.camera,
  look: game.look,
  dir: game.playing ? game.dir : 1,
  stamp: tape.stamp,
  hint: game.control ? clamp(0.75 + game.exposure * 1.6) : 0.6,
  mood: {
    time: w.time, tape: game.playing ? 0 : 1, fade: game.fade,
    skip: Math.max(game.rewind ? 0.8 : game.exposure * 0.7, tape.noise),
    warmth: 0.35 + 0.5 * w.power, flash: 0,
  },
})

const steer = () => {
  const { camera } = game, scale = parts.view.clientHeight / camera.h, c = w.creature.p
  return readInput({ x: parts.view.clientWidth / 2 + (c.x - camera.x) * scale, y: parts.view.clientHeight / 2 + (c.y - camera.y) * scale }, 120)
}

const tick = (dt: number) => {
  game.input = tests?.drive?.() ?? steer()
  if (game.playing) hearFrom(game.camera.x, game.camera.h * 1.1)
  step(dt)
  stepCaptions(dt)
  const job = game.job, singing = game.tune !== null && w.creature.carried < 1
  setDots(game.dots, game.playing && !titled && (w.creature.carried >= 1 || singing || job !== null && job.person !== null && jobNear(job)), singing)
  showKeys(game.playing && game.control && !titled)
}

let last = performance.now()
const frame = (now: number) => {
  const dt = Math.min((now - last) / 1000, 0.05)
  last = now
  if (paused) {
    if (steer().press) pause(false)
  } else {
    tick(dt)
    if (titled && game.input.press) parts.menu.querySelector('button')?.click()
    scene(w, view())
  }
  if (!tests) requestAnimationFrame(frame)
}

void Promise.all(['600 20px Jost', '800 20px Jost', 'italic 500 20px "EB Garamond"', '20px "B612 Mono"'].map(f => document.fonts.load(f))).then(() => {
  title()
  requestAnimationFrame(frame)
})

