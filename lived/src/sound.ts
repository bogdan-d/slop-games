// Every effect is synthesised once, forwards, the way people would hear it.
// While time runs backwards for them we simply play the same buffer reversed.
import { TAU, clamp, hash } from './math.ts'
import { BEAT, CHORDS, NOTES, hertz } from './tune.ts'

const RATE = 44100
type Voice = (t: number, i: number) => number

const white = (i: number, seed = 0) => hash(i * 1.0 + seed * 7919) * 2 - 1
const fall = (t: number, rate: number) => Math.exp(-t * rate)
/** One-pole low-pass with its own memory. */
const low = (cut: number) => { let y = 0; const k = 1 - Math.exp((-TAU * cut) / RATE); return (x: number) => (y += (x - y) * k) }
/** Resonant band-pass. */
const band = (freq: number, q: number) => {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  return (x: number, f = freq) => {
    const w0 = (TAU * f) / RATE, alpha = Math.sin(w0) / (2 * q), a0 = 1 + alpha
    const y = (alpha * x - alpha * x2 + 2 * Math.cos(w0) * y1 - (1 - alpha) * y2) / a0
    x2 = x1; x1 = x; y2 = y1; y1 = y
    return y
  }
}

/** Recipes: length in seconds and a maker that returns a fresh voice. */
const recipes = {
  smash: [0.95, () => {
    const hi = band(5200, 0.9), pings = Array.from({ length: 9 }, (_, k) => ({ f: 1900 + hash(k * 3) * 5200, at: hash(k * 5) * 0.2, r: 9 + hash(k * 7) * 16 }))
    return (t, i) => hi(white(i)) * fall(t, 16) * 2.6 + pings.reduce((s, p) => s + (t > p.at ? Math.sin(TAU * p.f * t) * fall(t - p.at, p.r) * 0.16 : 0), 0)
  }],
  knock: [0.45, () => { const l = low(900); return (t, i) => Math.sin(TAU * (150 - t * 90) * t) * fall(t, 16) * 0.8 + l(white(i)) * fall(t, 50) + (t > 0.13 ? Math.sin(TAU * 190 * t) * fall(t - 0.13, 24) * 0.4 : 0) }],
  clang: [1.2, () => { const b = band(2300, 1.2), parts = [172, 281, 409, 603, 871, 1290]; return (t, i) => parts.reduce((s, f, k) => s + Math.sin(TAU * f * t + k) * fall(t, 3.4 + k * 1.5), 0) * 0.2 + b(white(i)) * fall(t, 22) * 1.8 }],
  scrape: [0.55, () => { const b = band(2600, 5); return (t, i) => b(white(i), 1800 + Math.sin(t * 60) * 600 + t * 2400) * Math.sin(clamp(t / 0.55) * Math.PI) * 1.5 }],
  leaf: [0.4, () => { const b = band(4200, 0.8); return (t, i) => b(white(i)) * (Math.sin(clamp(t / 0.4) * Math.PI) * (0.4 + 0.6 * Math.abs(Math.sin(t * 46)))) * 0.7 }],
  cloth: [0.9, () => { const l = low(1500); return (t, i) => l(white(i)) * Math.sin(clamp(t / 0.9) * Math.PI) ** 2 * 0.9 }],
  tap: [0.07, () => { const l = low(2600); return (t, i) => (l(white(i)) * 0.7 + Math.sin(TAU * 320 * t)) * fall(t, 70) }],
  step: [0.14, () => { const l = low(700); return (t, i) => (l(white(i)) + Math.sin(TAU * 95 * t) * 0.8) * fall(t, 34) }],
  // Backwards this is a long warm swell. Forwards it is the worst sound in the game.
  swell: [2.8, () => {
    const l = low(420), b = band(900, 0.8)
    return (t, i) => Math.sin(TAU * (62 * t - 14 * t * t * 0.4)) * fall(t, 1.6) * 0.9 + l(white(i)) * fall(t, 2.4) * 1.7 + b(white(i, 2)) * fall(t, 13) * 1.6
      + [110, 164.8, 220, 261.6].reduce((s, f, k) => s + Math.sin(TAU * f * t * (1 + 0.003 * k)) * fall(t, 1.3 + k * 0.3), 0) * 0.12
  }],
  cry: [1.15, () => {
    // A throat: a buzzing source through three mouth shapes, falling away as breath runs out.
    const f1 = band(850, 6), f2 = band(1450, 8), f3 = band(2900, 9)
    let phase = 0
    return (t, i) => {
      const pitch = 430 + 150 * Math.sin(clamp(t / 0.3) * Math.PI * 0.5) - 190 * t * t + Math.sin(TAU * 7 * t) * 13 + white(Math.floor(i / 300)) * 10
      phase += pitch / RATE
      const buzz = 2 * (phase % 1) - 1 + white(i) * 0.16, env = clamp(t / 0.05) * fall(Math.max(0, t - 0.35), 3)
      return (f1(buzz) * 1.7 + f2(buzz) * 1.1 + f3(buzz) * 0.5) * env * 1.5
    }
  }],
  flare: [1.5, () => { const l = low(1100), h = band(3600, 0.7); return (t, i) => (Math.sin(TAU * (120 - 60 * t) * t) * fall(t, 15) + l(white(i)) * fall(t, 11) * 2.2) * 0.9 + h(white(i, 3)) * fall(t, 2.6) * 0.75 * (0.7 + 0.3 * Math.sin(t * 90)) }],
  door: [0.7, () => { const b = band(700, 1.2); return (t, i) => b(white(i), 500 + t * 900) * Math.sin(clamp(t / 0.6) * Math.PI) * 1.3 + (t > 0.55 ? Math.sin(TAU * 80 * t) * fall(t - 0.55, 30) * 0.9 : 0) }],
  bolt: [0.9, () => { const l = low(1800); return (t, i) => [0, 0.24, 0.5].reduce((s, a, k) => s + (t > a ? (Math.sin(TAU * (110 + k * 24) * t) + l(white(i)) * 0.8) * fall(t - a, 26) : 0), 0) * 0.8 }],
  // Forwards the lights die. Backwards they come home.
  dark: [3.2, () => { let p = 0; const l = low(700); return (t) => { p += (118 * fall(t, 0.95) + 5) / RATE; const saw = 2 * (p % 1) - 1; return l(saw + 0.5 * Math.sin(TAU * p * 3)) * fall(t, 0.6) * 0.9 } }],
  spark: [0.5, () => { const h = band(4800, 1.4); return (t, i) => h(white(i)) * (hash(Math.floor(t * 70)) > 0.55 ? 1 : 0.05) * fall(t, 6) * 1.8 }],
  crack: [0.7, () => { const h = band(6100, 2); return (t, i) => h(white(i)) * (fall(t, 60) + (t > 0.05 ? fall(t - 0.05, 70) * 0.8 : 0) + (t > 0.13 ? fall(t - 0.13, 50) * 0.6 : 0)) * 3 + Math.sin(TAU * 2740 * t) * fall(t, 9) * 0.22 + Math.sin(TAU * 4110 * t) * fall(t, 12) * 0.14 }],
  ringing: [0.9, () => (t) => (Math.sin(TAU * 3140 * t) + Math.sin(TAU * 3163 * t)) * 0.2 * Math.sin(clamp(t / 0.9) * Math.PI)],
  fire: [2.6, () => { const l = low(300), h = band(1500, 0.6); return (t, i) => (l(white(i)) * 2.4 + h(white(i, 5)) * 0.5) * clamp(t / 0.25) * fall(t, 1.1) }],
  thud: [0.6, () => { const l = low(300); return (t, i) => (Math.sin(TAU * (74 - 40 * t) * t) + l(white(i)) * 1.2) * fall(t, 9) }],
  stamp: [1.6, () => (t) => [220, 329.6, 440].reduce((s, f, k) => s + Math.sin(TAU * f * t) * fall(t, 2.6 + k), 0) * 0.24],
  hiss: [1.2, () => { const h = band(3000, 0.4); return (t, i) => h(white(i)) * 0.5 * clamp(t / 0.02) * fall(Math.max(0, t - 0.9), 20) }],
} satisfies Record<string, [number, () => Voice]>
export type SoundName = keyof typeof recipes
export const lengthOf = (name: SoundName) => recipes[name][0]

let audio: AudioContext | null = null
let master: GainNode, music: GainNode, room: GainNode
const buffers = new Map<string, { ahead: AudioBuffer; back: AudioBuffer }>()
const state = { dir: -1, listener: 0, width: 900, muted: false, bed: null as Bed | null }

const bake = (seconds: number, voice: Voice) => {
  const n = Math.ceil(seconds * RATE), ahead = audio!.createBuffer(1, n, RATE), back = audio!.createBuffer(1, n, RATE)
  const a = ahead.getChannelData(0), b = back.getChannelData(0)
  let peak = 0
  for (let i = 0; i < n; i++) { a[i] = voice(i / RATE, i) * clamp((n - i) / 300); peak = Math.max(peak, Math.abs(a[i])) }
  for (let i = 0; i < n; i++) { a[i] *= 0.85 / (peak || 1); b[n - 1 - i] = a[i] }
  return { ahead, back }
}
const bufferOf = (name: SoundName) => {
  let b = buffers.get(name)
  if (!b) { const [seconds, make] = recipes[name]; b = bake(seconds, make()); buffers.set(name, b) }
  return b
}

/** A plucked tine with a drop of water in it: what a falling drop sounds like. */
const pluckOf = (pitch: number) => {
  const key = `pluck${pitch}`
  let b = buffers.get(key)
  if (!b) {
    const f = hertz(pitch)
    b = bake(1.5, t => Math.sin(TAU * f * t) * fall(t, 3.2) * 0.7 + Math.sin(TAU * f * 2.01 * t) * fall(t, 6) * 0.22 + Math.sin(TAU * f * 5.4 * t) * fall(t, 26) * 0.2 + Math.sin(TAU * (f * 1.5 + 900 * t) * t) * fall(t, 40) * 0.25)
    buffers.set(key, b)
  }
  return b
}

/** Browsers only allow sound after a key or click. Safe to call often. */
export const wakeSound = () => {
  if (audio) { if (audio.state === 'suspended') void audio.resume(); return }
  audio = new AudioContext({ sampleRate: RATE })
  master = audio.createGain(); master.gain.value = state.muted ? 0 : 0.85
  const limit = audio.createDynamicsCompressor()
  limit.threshold.value = -14; limit.ratio.value = 6; limit.attack.value = 0.004; limit.release.value = 0.22
  master.connect(limit).connect(audio.destination)
  music = audio.createGain(); music.gain.value = 0.5; music.connect(master)
  // The ship around everything: a short metal room.
  const n = RATE * 1.7, tail = audio.createBuffer(2, n, RATE)
  for (let c = 0; c < 2; c++) { const d = tail.getChannelData(c), l = low(3600); for (let i = 0; i < n; i++) d[i] = l(white(i, c + 11)) * fall(i / RATE, 3.4) }
  const verb = audio.createConvolver(); verb.buffer = tail
  room = audio.createGain(); room.gain.value = 0.34
  room.connect(verb).connect(master); music.connect(room)
  for (const name of Object.keys(recipes) as SoundName[]) bufferOf(name)
}

const panAt = (x: number) => clamp((x - state.listener) / state.width, -0.9, 0.9)
const place = (x: number, gain: number) => {
  const g = audio!.createGain(), p = audio!.createStereoPanner()
  const away = Math.abs(x - state.listener) / state.width
  g.gain.value = gain * clamp(1.35 - away * 0.75, 0, 1)
  p.pan.value = panAt(x)
  g.connect(p); p.connect(master); p.connect(room)
  return g
}

type Options = { x?: number; y?: number; gain?: number; rate?: number; /** Belongs to our time, not theirs: never reversed. */ plain?: boolean }
let onPlay: ((name: string, o: { x: number; gain: number; rate: number }, length: number) => void) | null = null
/** Lets the recorder write down everything people could have heard. */
export const overhear = (fn: typeof onPlay) => { onPlay = fn }

export const sfx = (name: SoundName, { x = state.listener, gain = 0.7, rate = 1, plain = false }: Options = {}) => {
  const length = lengthOf(name) / rate
  if (!plain) onPlay?.(name, { x, gain, rate }, length)
  if (!audio) return
  const b = bufferOf(name), s = audio.createBufferSource()
  s.buffer = state.dir < 0 && !plain ? b.back : b.ahead
  s.playbackRate.value = rate
  s.connect(place(x, gain)); s.start()
}

/** One note of the lullaby. `flight` is how long the drop has been, or will be, in the air. */
export const note = (index: number, voice: 'drop' | 'hum' | 'voice' | 'box', x = state.listener, flight = 0.3) => {
  const n = NOTES[index]
  onPlay?.(`${voice}:${index}`, { x, gain: 1, rate: 1 }, voice === 'drop' ? flight : n.beats * BEAT)
  if (!audio) return
  const now = audio.currentTime
  if (voice === 'drop' || voice === 'box') {
    const b = pluckOf(n.pitch + (voice === 'box' ? 0 : 12)), s = audio.createBufferSource()
    if (state.dir < 0 && voice === 'drop') { s.buffer = b.back; s.connect(place(x, 0.5)); s.start(now, Math.max(0, b.back.duration - flight)) }
    else { s.buffer = b.ahead; s.connect(place(x, voice === 'box' ? 0.42 : 0.5)); s.start(now) }
    return
  }
  // Humming: as long in as it is out, so it is the same both ways.
  const long = n.beats * BEAT * 1.12, f = hertz(n.pitch), out = audio.createGain(), wob = audio.createOscillator(), depth = audio.createGain()
  out.gain.setValueAtTime(0, now); out.gain.linearRampToValueAtTime(1, now + long / 2); out.gain.linearRampToValueAtTime(0, now + long)
  wob.frequency.value = 5.2; depth.gain.value = f * 0.007; wob.connect(depth); wob.start(now); wob.stop(now + long)
  const parts: [OscillatorType, number, number][] = voice === 'hum' ? [['sine', 1, 0.5], ['sine', 2, 0.12], ['triangle', 0.5, 0.2]] : [['triangle', 1, 0.42], ['sine', 2, 0.16], ['sine', 3, 0.05]]
  for (const [type, k, gain] of parts) {
    const o = audio.createOscillator(), g = audio.createGain()
    o.type = type; o.frequency.value = f * k; g.gain.value = gain; depth.connect(o.frequency)
    o.connect(g).connect(out); o.start(now); o.stop(now + long)
  }
  const soft = audio.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = voice === 'hum' ? 1700 : 2300
  out.connect(soft).connect(place(x, voice === 'hum' ? 0.62 : 0.55))
}

/** Continuous sound: a slow pad under everything, plus whatever the place itself makes. */
export type BedName = 'title' | 'stove' | 'siege' | 'dark' | 'galley' | 'garden' | 'dance' | 'quiet' | 'meadow' | 'tape' | 'none'
type Bed = { name: BedName; stop: () => void }
type Recipe = { pad: number; bright: number; low: number; every: number; engine: number; air: number; airCut: number; tune?: 'waltz' | 'box' | 'slow' }
const beds: Record<BedName, Recipe> = {
  title: { pad: 0.5, bright: 700, low: -12, every: 5.2, engine: 0.1, air: 0.05, airCut: 300, tune: 'slow' },
  stove: { pad: 0.42, bright: 380, low: -24, every: 6.5, engine: 0, air: 0.2, airCut: 240 },
  siege: { pad: 0.5, bright: 460, low: -24, every: 5, engine: 0, air: 0.1, airCut: 180 },
  dark: { pad: 0.2, bright: 320, low: -24, every: 9, engine: 0, air: 0.07, airCut: 140 },
  galley: { pad: 0.44, bright: 900, low: -12, every: 4.2, engine: 0.14, air: 0.05, airCut: 500 },
  garden: { pad: 0.46, bright: 1300, low: 0, every: 4.8, engine: 0.07, air: 0.07, airCut: 2400, tune: 'slow' },
  dance: { pad: 0.2, bright: 1500, low: 0, every: 3 * 0.34, engine: 0.06, air: 0.05, airCut: 900, tune: 'waltz' },
  quiet: { pad: 0.4, bright: 1000, low: -12, every: 5, engine: 0.08, air: 0.03, airCut: 600 },
  meadow: { pad: 0.5, bright: 1700, low: 0, every: 4.4, engine: 0, air: 0.16, airCut: 900 },
  tape: { pad: 0, bright: 400, low: -12, every: 6, engine: 0.05, air: 0.1, airCut: 4200 },
  none: { pad: 0, bright: 400, low: 0, every: 6, engine: 0, air: 0, airCut: 200 },
}

export const setBed = (name: BedName) => {
  if (!audio || state.bed?.name === name) return
  state.bed?.stop()
  const b = beds[name], ctx = audio, bus = ctx.createGain(), start = ctx.currentTime
  bus.gain.setValueAtTime(0, start); bus.gain.linearRampToValueAtTime(1, start + 2.5); bus.connect(music)
  const stopping: AudioScheduledSourceNode[] = []
  if (b.air > 0) {
    const n = RATE * 4, noise = ctx.createBuffer(1, n, RATE), d = noise.getChannelData(0)
    for (let i = 0; i < n; i++) d[i] = white(i, 21) * Math.sin((i / n) * Math.PI) ** 0.5
    for (const off of [0, 2]) {
      const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain()
      s.buffer = noise; s.loop = true; f.type = 'lowpass'; f.frequency.value = b.airCut; g.gain.value = b.air
      s.connect(f).connect(g).connect(bus); s.start(start, off); stopping.push(s)
    }
  }
  if (b.engine > 0) for (const f of [54.7, 55.3, 109.8]) { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = f; g.gain.value = b.engine * (f > 100 ? 0.3 : 0.6); o.connect(g).connect(bus); o.start(start); stopping.push(o) }

  let bar = 0, next = start + 0.4
  const swell = (pitch: number, at: number, long: number, gain: number, cut: number) => {
    const g = ctx.createGain(), f = ctx.createBiquadFilter()
    f.type = 'lowpass'; f.frequency.value = cut
    // Backwards notes grow and then stop. Forwards notes start and then fade.
    const peak = state.dir < 0 ? 0.72 : 0.12
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(gain, at + long * peak); g.gain.linearRampToValueAtTime(0, at + long)
    for (const detune of [-5, 4]) { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = hertz(pitch); o.detune.value = detune; o.connect(f); o.start(at); o.stop(at + long + 0.05) }
    f.connect(g).connect(bus)
  }
  const pluck = (pitch: number, at: number, gain: number) => { const s = ctx.createBufferSource(), g = ctx.createGain(), p = pluckOf(pitch); s.buffer = state.dir < 0 ? p.back : p.ahead; g.gain.value = gain; s.connect(g).connect(bus); s.start(state.dir < 0 ? Math.max(at - 1.2, ctx.currentTime) : at) }
  const timer = setInterval(() => {
    while (next < ctx.currentTime + 1.6) {
      const chord = CHORDS[bar % CHORDS.length]
      if (b.pad > 0) chord.forEach((p, k) => swell(p + b.low, next + k * 0.05, b.every * 1.35, (b.pad * 0.09) / (1 + k * 0.25), b.bright * (1 + k * 0.2)))
      if (b.tune === 'waltz') {
        // One bar of three: bass, chord, chord, with the lullaby on top as a dance tune.
        const beat = b.every / 3
        pluck(chord[0], next, 0.5)
        for (const k of [1, 2]) for (const p of chord.slice(1)) pluck(p, next + beat * k, 0.16)
        let at = 0
        for (const n of NOTES) { if (Math.floor(at / 3) === bar % CHORDS.length) pluck(n.pitch + 12, next + (at % 3) * beat, 0.34); at += n.beats }
      } else if (b.tune === 'slow' && bar % 2 === 0) {
        const n = NOTES[(bar / 2) % NOTES.length]
        pluck(n.pitch + 12, next + 0.6, 0.2)
      }
      next += b.every
      bar++
    }
  }, 250)
  state.bed = {
    name,
    stop: () => {
      clearInterval(timer)
      const t = ctx.currentTime
      bus.gain.cancelScheduledValues(t); bus.gain.setValueAtTime(bus.gain.value, t); bus.gain.linearRampToValueAtTime(0, t + 1.6)
      for (const s of stopping) s.stop(t + 1.7)
      setTimeout(() => bus.disconnect(), 2600)
    },
  }
}

export const hearFrom = (x: number, width: number) => { state.listener = x; state.width = width }
/** -1 while human time runs backwards for us. */
export const setTimeDirection = (dir: -1 | 1) => { state.dir = dir }
export const toggleMute = () => { state.muted = !state.muted; if (audio) master.gain.setTargetAtTime(state.muted ? 0 : 0.85, audio.currentTime, 0.05); return state.muted }
export const pauseSound = (on: boolean) => { if (audio) void (on ? audio.suspend() : audio.resume()) }
