// Keyboard, mouse, touch and gamepad, reduced to a direction and two verbs.
import type { Vec } from './math.ts'

const held = new Set<string>()
let pointer: { x: number; y: number } | null = null
let humPressed = false
const buttons = { mend: false }
let pads = { hum: false, any: false }

const KEYS: Record<string, string> = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down',
  Space: 'mend', KeyE: 'mend', Enter: 'mend', KeyQ: 'hum', KeyH: 'hum',
}

export const listenForInput = (stage: HTMLElement, mendKey: HTMLElement, humKey: HTMLElement) => {
  addEventListener('keydown', e => {
    const k = KEYS[e.code]
    // The menu keeps its own keys.
    if (!k || (e.target instanceof Element && e.target.closest('#menu'))) return
    e.preventDefault()
    if (k === 'hum' && !e.repeat) humPressed = true
    held.add(k)
  })
  addEventListener('keyup', e => { const k = KEYS[e.code]; if (k) held.delete(k) })
  addEventListener('blur', () => { held.clear(); pointer = null; buttons.mend = false })
  stage.addEventListener('pointerdown', e => {
    if (e.button === 2) { humPressed = true; return }
    pointer = { x: e.clientX, y: e.clientY }
  })
  addEventListener('pointermove', e => { if (pointer) pointer = { x: e.clientX, y: e.clientY } })
  for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => { pointer = null; buttons.mend = false })
  stage.addEventListener('contextmenu', e => e.preventDefault())
  mendKey.addEventListener('pointerdown', e => { e.stopPropagation(); buttons.mend = true })
  humKey.addEventListener('pointerdown', e => { e.stopPropagation(); humPressed = true })
}

/** Reads and clears what happened since the last frame. `self` is where the creature is on screen, for steering by pointer. */
export const readInput = (self: Vec, reach: number) => {
  let x = +held.has('right') - +held.has('left'), y = +held.has('down') - +held.has('up')
  let mend = held.has('mend') || buttons.mend, press = false
  if (pointer && !buttons.mend) { x += (pointer.x - self.x) / reach; y += (pointer.y - self.y) / reach }
  const pad = navigator.getGamepads?.().find(p => p?.connected)
  if (pad) {
    const [ax = 0, ay = 0] = pad.axes
    if (Math.hypot(ax, ay) > 0.18) { x += ax; y += ay }
    x += +(pad.buttons[15]?.pressed ?? false) - +(pad.buttons[14]?.pressed ?? false)
    y += +(pad.buttons[13]?.pressed ?? false) - +(pad.buttons[12]?.pressed ?? false)
    mend ||= pad.buttons[0]?.pressed ?? false
    const hum = (pad.buttons[2]?.pressed || pad.buttons[1]?.pressed) ?? false, any = pad.buttons.some(b => b.pressed)
    if (hum && !pads.hum) humPressed = true
    press = any && !pads.any
    pads = { hum, any }
  }
  const size = Math.hypot(x, y)
  if (size > 1) { x /= size; y /= size }
  const out = { x, y, mend, hum: humPressed, /** A gamepad button went down: what a click would be for everyone else. */ press }
  humPressed = false
  return out
}
export type Input = ReturnType<typeof readInput>
