// Small breakable objects. Each is drawn whole once; its shards are cut from that drawing.
import { TAU, hash } from '../math.ts'

type Ctx = CanvasRenderingContext2D
type Def = { w: number; h: number; draw: (c: Ctx) => void }

const fill = (c: Ctx, colour: string, path: () => void) => { c.fillStyle = colour; c.beginPath(); path(); c.fill() }
const shine = (c: Ctx, x: number, y: number, h: number) => { c.fillStyle = 'rgba(255,255,255,0.5)'; c.fillRect(x, y, 1.6, h) }

/** Drawn with the origin at the middle of the base, y up being negative. Sizes in ship units. */
const defs = {
  plate: { w: 24, h: 24, draw: c => { fill(c, '#f6f1e6', () => c.arc(0, -12, 11.5, 0, TAU)); c.strokeStyle = '#6f9fb3'; c.lineWidth = 1.6; c.beginPath(); c.arc(0, -12, 8.4, 0, TAU); c.stroke(); fill(c, '#e6ddcb', () => c.arc(0, -12, 5.6, 0, TAU)) } },
  bowl: { w: 22, h: 12, draw: c => { fill(c, '#d8765a', () => { c.moveTo(-10.5, -11.5); c.lineTo(10.5, -11.5); c.quadraticCurveTo(9, 0, 4, 0); c.lineTo(-4, 0); c.quadraticCurveTo(-9, 0, -10.5, -11.5) }); c.fillStyle = '#f3e3c8'; c.fillRect(-10.5, -11.5, 21, 2.4) } },
  mug: { w: 16, h: 14, draw: c => { c.strokeStyle = '#e3b35a'; c.lineWidth = 2.2; c.beginPath(); c.arc(5.4, -7, 3.6, -1.3, 1.3); c.stroke(); c.fillStyle = '#e3b35a'; c.fillRect(-6.5, -13.5, 11.5, 13.5); c.fillStyle = '#b5802f'; c.fillRect(-6.5, -10, 11.5, 2); shine(c, -4.8, -12, 10) } },
  jar: { w: 14, h: 22, draw: c => { fill(c, '#d99a4e', () => c.roundRect(-6, -18, 12, 18, 2.5)); c.fillStyle = '#efe8d8'; c.fillRect(-6.5, -21.5, 13, 4.4); c.fillStyle = '#f7efdd'; c.fillRect(-4, -12, 8, 6); shine(c, -4.6, -16, 13) } },
  bottle: { w: 11, h: 28, draw: c => { fill(c, '#5e9a6c', () => { c.moveTo(-5, 0); c.lineTo(5, 0); c.lineTo(5, -15); c.quadraticCurveTo(4.6, -19, 2, -20.5); c.lineTo(2, -28); c.lineTo(-2, -28); c.lineTo(-2, -20.5); c.quadraticCurveTo(-4.6, -19, -5, -15) }); c.fillStyle = '#f1e7cf'; c.fillRect(-5, -13, 10, 8); shine(c, -3.6, -16, 13) } },
  glass: { w: 10, h: 14, draw: c => { fill(c, 'rgba(205,232,240,0.85)', () => { c.moveTo(-4.6, -13.5); c.lineTo(4.6, -13.5); c.lineTo(3.6, 0); c.lineTo(-3.6, 0) }); c.fillStyle = 'rgba(140,195,215,0.8)'; c.fillRect(-4, -8, 8, 7.4); shine(c, -3.2, -12, 10) } },
  pot: { w: 24, h: 34, draw: c => { for (let i = 0; i < 7; i++) { c.save(); c.translate(0, -13); c.rotate((i - 3) * 0.42); fill(c, i % 2 ? '#5fa268' : '#478a58', () => { c.moveTo(0, 0); c.quadraticCurveTo(-5, -10, 0, -20); c.quadraticCurveTo(5, -10, 0, 0) }); c.restore() } fill(c, '#c36f45', () => { c.moveTo(-8, -14); c.lineTo(8, -14); c.lineTo(5.5, 0); c.lineTo(-5.5, 0) }); c.fillStyle = '#d98a5e'; c.fillRect(-9, -15.5, 18, 4) } },
  frame: { w: 24, h: 20, draw: c => { c.fillStyle = '#9d6d43'; c.fillRect(-11.5, -19.5, 23, 19.5); c.fillStyle = '#cfe3e6'; c.fillRect(-9, -17, 18, 14.5); fill(c, '#d98a5e', () => c.arc(-3.4, -8.4, 3, 0, TAU)); fill(c, '#6b5a8e', () => c.arc(3.2, -8, 3.2, 0, TAU)); c.fillStyle = '#7fa86a'; c.fillRect(-9, -5.6, 18, 3.1) } },
  beaker: { w: 16, h: 20, draw: c => { fill(c, 'rgba(210,236,236,0.85)', () => { c.moveTo(-3, -19.5); c.lineTo(3, -19.5); c.lineTo(3, -12); c.lineTo(7.4, 0); c.lineTo(-7.4, 0); c.lineTo(-3, -12) }); fill(c, '#8fd07a', () => { c.moveTo(-4.8, -7); c.lineTo(4.8, -7); c.lineTo(7, -0.6); c.lineTo(-7, -0.6) }); shine(c, -1.6, -18, 7) } },
  screen: { w: 36, h: 30, draw: c => { fill(c, '#3b4654', () => c.roundRect(-17.5, -29.5, 35, 24, 3)); c.fillStyle = '#8fe0c9'; c.fillRect(-14.5, -26.5, 29, 18); c.fillStyle = '#3b4654'; c.fillRect(-2.4, -6, 4.8, 4); c.fillRect(-8, -2.4, 16, 2.4); c.strokeStyle = '#2f7f70'; c.lineWidth = 1.2; c.beginPath(); c.moveTo(-12, -16); c.lineTo(-5, -16); c.lineTo(-2, -22); c.lineTo(2, -12); c.lineTo(5, -16); c.lineTo(12, -16); c.stroke() } },
  player: { w: 44, h: 18, draw: c => { fill(c, '#a8432f', () => c.roundRect(-21, -9, 42, 9, 2)); c.fillStyle = '#e8d4a8'; c.fillRect(-21, -10.5, 42, 2.6); fill(c, '#1c1a20', () => c.ellipse(-4, -12, 14, 3.4, 0, 0, TAU)); fill(c, '#e0a24a', () => c.ellipse(-4, -12.2, 4, 1.1, 0, 0, TAU)); c.strokeStyle = '#d9d9d2'; c.lineWidth = 1.6; c.beginPath(); c.moveTo(16, -16); c.lineTo(15, -12); c.lineTo(4, -12.6); c.stroke() } },
  toolbox: { w: 34, h: 20, draw: c => { c.fillStyle = '#c23b2c'; c.fillRect(-16.5, -14, 33, 14); c.fillStyle = '#e25a45'; c.fillRect(-16.5, -14, 33, 3.4); c.strokeStyle = '#2b2b30'; c.lineWidth = 2; c.beginPath(); c.moveTo(-7, -14); c.lineTo(-7, -19); c.lineTo(7, -19); c.lineTo(7, -14); c.stroke(); c.fillStyle = '#e8e2d0'; c.fillRect(-3, -10, 6, 3) } },
  chair: { w: 34, h: 52, draw: c => { c.strokeStyle = '#9a5a35'; c.lineWidth = 3.6; c.lineCap = 'round'; c.beginPath(); c.moveTo(-11, 0); c.lineTo(-10, -26); c.moveTo(12, 0); c.lineTo(11, -26); c.moveTo(-11, -26); c.lineTo(-15, -51); c.stroke(); c.fillStyle = '#b9713f'; c.fillRect(-14, -28, 28, 5); c.fillRect(-16.4, -50, 4, 17) } },
  stool: { w: 30, h: 30, draw: c => { c.strokeStyle = '#8a8f98'; c.lineWidth = 3; c.beginPath(); c.moveTo(-9, 0); c.lineTo(-5, -25); c.moveTo(9, 0); c.lineTo(5, -25); c.moveTo(-7, -11); c.lineTo(7, -11); c.stroke(); fill(c, '#a5483a', () => c.roundRect(-13, -30, 26, 6, 3)) } },
  drip: { w: 26, h: 92, draw: c => { c.strokeStyle = '#b8c4c8'; c.lineWidth = 2.6; c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -88); c.moveTo(-10, 0); c.lineTo(10, 0); c.moveTo(-7, -86); c.lineTo(7, -86); c.stroke(); fill(c, 'rgba(214,238,232,0.95)', () => c.roundRect(-11, -84, 10, 18, 3)); c.fillStyle = '#8fc7b4'; c.fillRect(-10, -76, 8, 9) } },
  slice: { w: 26, h: 16, draw: c => { c.fillStyle = '#f4efe4'; c.fillRect(-12, -2.4, 24, 2.4); c.fillStyle = '#e8c48c'; c.fillRect(-7, -8, 14, 5.6); c.fillStyle = '#f6c9cf'; c.fillRect(-7, -11.5, 14, 4) } },
  lantern: { w: 16, h: 24, draw: c => { c.strokeStyle = '#4a4438'; c.lineWidth = 1.6; c.beginPath(); c.arc(0, -17, 5, Math.PI, 0); c.stroke(); c.fillStyle = '#4a4438'; c.fillRect(-6, -17, 12, 3); c.fillRect(-6, -3, 12, 3); c.fillStyle = '#ffe6a6'; c.fillRect(-4.6, -14, 9.2, 11) } },
} satisfies Record<string, Def>
export type Item = keyof typeof defs

const SCALE = 5
const PIECES = 7
type Sprite = { whole: HTMLCanvasElement; pieces: { image: HTMLCanvasElement; cx: number; cy: number }[]; ox: number; oy: number }
const sprites = new Map<Item, Sprite>()

const sheet = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = Math.ceil(w * SCALE); c.height = Math.ceil(h * SCALE); return c }

const spriteOf = (item: Item): Sprite => {
  const ready = sprites.get(item)
  if (ready) return ready
  const { w, h, draw } = defs[item]
  const pw = w + 12, ph = h + 10, ox = pw / 2, oy = ph - 4
  const whole = sheet(pw, ph), c = whole.getContext('2d')!
  c.scale(SCALE, SCALE); c.translate(ox, oy)
  draw(c)
  // Cut into wedges round a point near the middle.
  const cx = ox + (hash(item.length * 7) - 0.5) * w * 0.2, cy = oy - h / 2
  const angles = Array.from({ length: PIECES }, (_, i) => (i + (hash(item.charCodeAt(0) + i * 5) - 0.5) * 0.6) / PIECES * TAU)
  const pieces = angles.map((a, i) => {
    const b = angles[(i + 1) % PIECES] + (i === PIECES - 1 ? TAU : 0), mid = (a + b) / 2
    const image = sheet(pw, ph), g = image.getContext('2d')!
    g.scale(SCALE, SCALE)
    g.beginPath(); g.moveTo(cx, cy)
    for (const k of [a, mid, b]) g.lineTo(cx + Math.cos(k) * pw * 2, cy + Math.sin(k) * pw * 2)
    g.closePath(); g.clip()
    g.drawImage(whole, 0, 0, pw, ph)
    return { image, cx: cx + Math.cos(mid) * w * 0.26 - ox, cy: cy + Math.sin(mid) * h * 0.26 - oy }
  })
  const sprite = { whole, pieces, ox, oy }
  sprites.set(item, sprite)
  return sprite
}

export const drawItem = (c: Ctx, item: Item, x: number, y: number, angle = 0) => {
  const s = spriteOf(item)
  c.save()
  c.translate(x, y); c.rotate(angle)
  c.drawImage(s.whole, -s.ox, -s.oy, s.whole.width / SCALE, s.whole.height / SCALE)
  c.restore()
}

/**
 * An object somewhere between whole on its shelf (t = 0) and in pieces on the floor (t = 1).
 * From 1 to 0.4 the pieces find each other; from 0.4 to 0 the object leaps home.
 */
export const drawSmash = (c: Ctx, item: Item, x: number, y: number, fx: number, fy: number, t: number, seed: number) => {
  if (t <= 0) return drawItem(c, item, x, y)
  const spin = (hash(seed) - 0.5) * 5
  if (t < 0.4) {
    const u = t / 0.4
    const arc = Math.sin(u * Math.PI) * 14
    return drawItem(c, item, x + (fx - x) * u, y + (fy - y) * u * u - arc * (1 - u), spin * u)
  }
  const s = spriteOf(item), u = (t - 0.4) / 0.6, out = 1 - (1 - u) ** 2
  s.pieces.forEach((p, i) => {
    const sx = (hash(seed + i * 3) - 0.5) * 74, lie = (hash(seed + i * 5) - 0.5) * 2.6
    const hop = Math.sin(Math.min(u * 1.25, 1) * Math.PI) * (10 + hash(seed + i * 9) * 26)
    const px = fx + (p.cx + sx) * out + p.cx * (1 - out)
    const py = fy + (p.cy) * (1 - out) - 2.5 * out - hop
    c.save()
    c.translate(px, py); c.rotate(spin * (1 - out) + lie * out * 2); c.scale(1, 1 - 0.45 * out)
    c.translate(-p.cx, -p.cy)
    c.drawImage(p.image, -s.ox, -s.oy, p.image.width / SCALE, p.image.height / SCALE)
    c.restore()
  })
}
