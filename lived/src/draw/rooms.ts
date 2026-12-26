// Static set dressing: what each room looks like when nothing is wrong with it.
// Painted once per room into an offscreen canvas, in world coordinates.
import { TAU, hash, lerp } from '../math.ts'
import { L, M, U, crates, machines, rooms } from '../ship.ts'
import type { Box, RoomId } from '../ship.ts'

type Ctx = CanvasRenderingContext2D

const rect = (c: Ctx, x: number, y: number, w: number, h: number, fill: string, r = 0) => {
  c.fillStyle = fill
  if (!r) return c.fillRect(x, y, w, h)
  c.beginPath(); c.roundRect(x, y, w, h, r); c.fill()
}
const circle = (c: Ctx, x: number, y: number, r: number, fill: string) => { c.fillStyle = fill; c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill() }
const line = (c: Ctx, stroke: string, width: number, ...pts: number[]) => {
  c.strokeStyle = stroke; c.lineWidth = width; c.lineCap = c.lineJoin = 'round'
  c.beginPath(); c.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i + 1])
  c.stroke()
}
const text = (c: Ctx, s: string, x: number, y: number, size: number, fill: string, weight = 500) => {
  c.fillStyle = fill; c.font = `${weight} ${size}px Jost, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'
  c.fillText(s, x, y)
}

/** Back wall: a soft vertical gradient with panel seams, a skirting board and a floor edge. */
const wall = (c: Ctx, b: Box, top: string, mid: string, low: string, step = 0) => {
  const g = c.createLinearGradient(0, b.y0, 0, b.y1)
  g.addColorStop(0, top); g.addColorStop(0.45, mid); g.addColorStop(1, low)
  c.fillStyle = g
  c.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0)
  if (step) for (let x = b.x0 + step; x < b.x1 - 8; x += step) {
    line(c, 'rgba(0,0,0,0.16)', 1.6, x, b.y0 + 8, x, b.y1 - 12)
    line(c, 'rgba(255,255,255,0.07)', 1, x + 1.6, b.y0 + 8, x + 1.6, b.y1 - 12)
  }
}
const floor = (c: Ctx, b: Box, fill: string) => {
  rect(c, b.x0, b.y1 - 9, b.x1 - b.x0, 9, fill)
  rect(c, b.x0, b.y1 - 9, b.x1 - b.x0, 1.4, 'rgba(255,255,255,0.18)')
}
const pipe = (c: Ctx, x0: number, y0: number, x1: number, y1: number, r: number, fill: string) => {
  line(c, 'rgba(0,0,0,0.35)', r * 2 + 2, x0, y0 + 1.5, x1, y1 + 1.5)
  line(c, fill, r * 2, x0, y0, x1, y1)
  const flat = Math.abs(x1 - x0) > Math.abs(y1 - y0)
  line(c, 'rgba(255,255,255,0.25)', r * 0.5, x0 - (flat ? 0 : r * 0.4), y0 - (flat ? r * 0.4 : 0), x1 - (flat ? 0 : r * 0.4), y1 - (flat ? r * 0.4 : 0))
}
const ladder = (c: Ctx, x: number, y0: number, y1: number) => {
  for (let y = y1 - 6; y > y0; y -= 14) line(c, '#8b8f96', 3, x - 15, y, x + 15, y)
  line(c, '#a7abb2', 4, x - 16, y0, x - 16, y1); line(c, '#a7abb2', 4, x + 16, y0, x + 16, y1)
}
const stars = (c: Ctx, x: number, y: number, w: number, h: number, seed: number, r = 6) => {
  c.save()
  c.beginPath(); c.roundRect(x, y, w, h, r); c.clip()
  const g = c.createLinearGradient(x, y, x + w, y + h)
  g.addColorStop(0, '#0b1026'); g.addColorStop(1, '#1c1838')
  c.fillStyle = g; c.fillRect(x, y, w, h)
  for (let i = 0; i < w * h / 90; i++) circle(c, x + hash(seed + i * 3) * w, y + hash(seed + i * 3 + 1) * h, 0.3 + hash(seed + i * 3 + 2) ** 4 * 1.5, `rgba(235,240,255,${0.35 + hash(seed + i) * 0.65})`)
  c.restore()
}
const porthole = (c: Ctx, x: number, y: number, r: number, seed: number) => {
  circle(c, x, y, r + 5, '#8a8f98'); circle(c, x, y, r + 2, '#5a5f69')
  stars(c, x - r, y - r, r * 2, r * 2, seed, r)
}
const books = (c: Ctx, x: number, y: number, w: number, seed: number) => {
  const tones = ['#b8573f', '#3f7f8c', '#d8b04a', '#6b5a8e', '#7f9b57', '#d9cbb2']
  for (let i = 0, at = x; at < x + w - 4; i++) {
    const bw = 3.5 + hash(seed + i) * 4, bh = 14 + hash(seed + i * 5) * 9
    rect(c, at, y - bh, bw - 0.6, bh, tones[Math.floor(hash(seed + i * 9) * tones.length)])
    at += bw
  }
}
const jars = (c: Ctx, x: number, y: number, n: number, gap: number, seed: number) => {
  for (let i = 0; i < n; i++) {
    const h = 13 + hash(seed + i) * 8, hue = ['#d99a4e', '#9fbf6a', '#c96a55', '#e6d9b8', '#7fb0ad'][Math.floor(hash(seed + i * 7) * 5)]
    rect(c, x + i * gap, y - h, gap * 0.68, h, hue, 2); rect(c, x + i * gap, y - h - 2.5, gap * 0.68, 3.5, '#e9e2d2', 1)
    rect(c, x + i * gap + 1.4, y - h + 2, 1.6, h - 5, 'rgba(255,255,255,0.4)')
  }
}
const gauge = (c: Ctx, x: number, y: number, r: number, a: number) => {
  circle(c, x, y, r + 1.6, '#23262d'); circle(c, x, y, r, '#efe8d6')
  line(c, '#c0392b', 1.3, x, y, x + Math.cos(a) * r * 0.75, y + Math.sin(a) * r * 0.75)
}
const stripes = (c: Ctx, x: number, y: number, w: number, h: number) => {
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip()
  rect(c, x, y, w, h, '#d9a62e')
  for (let i = -h; i < w + h; i += 14) { c.fillStyle = '#22211f'; c.beginPath(); c.moveTo(x + i, y + h); c.lineTo(x + i + 7, y + h); c.lineTo(x + i + 7 + h, y); c.lineTo(x + i + h, y); c.fill() }
  c.restore()
}
const cable = (c: Ctx, x0: number, y0: number, x1: number, y1: number, sag: number, stroke: string, w = 2) => {
  c.strokeStyle = stroke; c.lineWidth = w; c.lineCap = 'round'
  c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo((x0 + x1) / 2, (y0 + y1) / 2 + sag, x1, y1); c.stroke()
}
const leafy = (c: Ctx, x: number, y: number, w: number, h: number, seed: number, tones: string[]) => {
  const n = Math.round(w * h / 46)
  for (let i = 0; i < n; i++) {
    const u = hash(seed + i * 3) * 2 - 1, v = hash(seed + i * 3 + 1)
    const lx = x + w / 2 + u * w * 0.5 * (1 - v * v * 0.55), ly = y + h - v * h
    const a = -Math.PI / 2 + u * 1.1 + (hash(seed + i * 11) - 0.5) * 0.9, len = 13 + hash(seed + i * 7) * 13
    c.save(); c.translate(lx, ly); c.rotate(a)
    c.fillStyle = tones[Math.floor(hash(seed + i * 5) * tones.length)]
    c.beginPath(); c.moveTo(0, 0); c.quadraticCurveTo(len * 0.5, -len * 0.32, len, 0); c.quadraticCurveTo(len * 0.5, len * 0.32, 0, 0); c.fill()
    c.strokeStyle = 'rgba(255,255,255,0.1)'; c.lineWidth = 0.8; c.beginPath(); c.moveTo(1, 0); c.lineTo(len * 0.85, 0); c.stroke()
    c.restore()
  }
}

const paint: Record<RoomId, (c: Ctx, b: Box) => void> = {
  stove(c, b) {
    // The inside of the ship's heating stove: firebrick, a grate, and a flue.
    wall(c, b, '#5b3a2e', '#7d4f3b', '#4a2f26')
    for (let row = 0, y = b.y0; y < b.y1; y += 16, row++) for (let x = b.x0 - (row % 2) * 17; x < b.x1; x += 34) {
      const k = hash(row * 31 + x)
      rect(c, x + 1, y + 1, 32, 14, k > 0.66 ? '#8a5641' : k > 0.33 ? '#7a4a38' : '#6b4031', 1.5)
    }
    c.fillStyle = '#2a1b17'; c.beginPath(); c.moveTo(168, 330); c.lineTo(232, 330); c.lineTo(222, 350); c.lineTo(178, 350); c.fill()
    for (let x = 74; x < 330; x += 13) { rect(c, x, M - 20, 6, 20, '#352a28'); rect(c, x, M - 20, 6, 2, '#6a5650') }
    rect(c, b.x0, M - 24, 280, 5, '#4a3b38')
    for (let i = 0; i < 5; i++) { const x = 92 + i * 48; c.save(); c.translate(x, M - 26); c.rotate((hash(i) - 0.5) * 0.3); rect(c, -20, -9, 42, 9, '#4a3226', 4); circle(c, 21, -4.5, 4.5, '#8f6a4c'); circle(c, 21, -4.5, 2.4, '#6f4f39'); c.restore() }
  },
  booth(c, b) {
    wall(c, b, '#3d4a5e', '#56667c', '#38445a', 74)
    pipe(c, 366, 326, 658, 326, 5, '#7d6a5a'); pipe(c, 366, 340, 658, 340, 3.5, '#6f7d86')
    // Desk under the window, sloped towards whoever sits at it.
    c.fillStyle = '#2b3342'; c.beginPath(); c.moveTo(376, M); c.lineTo(376, 474); c.lineTo(470, 486); c.lineTo(462, M); c.fill()
    c.fillStyle = '#46526a'; c.beginPath(); c.moveTo(372, 474); c.lineTo(376, 467); c.lineTo(476, 480); c.lineTo(474, 488); c.fill()
    for (let i = 0; i < 6; i++) circle(c, 392 + i * 13, 473 + i * 1.6, 2.6, ['#d85b3f', '#e8c15a', '#7fc38a'][i % 3])
    for (let i = 0; i < 3; i++) gauge(c, 506 + i * 34, 372, 12, -2 + i * 0.9)
    rect(c, 486, 396, 108, 26, '#2c3444', 3); text(c, 'HEATING', 540, 409.5, 13, '#e6b25a', 600)
    rect(c, 604, 392, 44, 3.6, '#7b6148'); books(c, 608, 392, 20, 41)
    rect(c, 500, 498, 34, 5, '#7b3f34', 2); rect(c, 514, 503, 5, 24, '#8a8f98'); rect(c, 504, 526, 26, 3, '#8a8f98')
    floor(c, b, '#262d3a')
  },
  aft(c, b) {
    wall(c, b, '#44535a', '#5f7276', '#3c4a50', 66)
    const names = ['VIV', 'AYA', 'MIM', 'TUT', 'OTTO']
    names.forEach((n, i) => {
      const x = 698 + i * 32
      rect(c, x, 404, 29, 118, ['#3f5c86', '#c8693f', '#4a9a90', '#cf9f3c', '#a8b6bd'][i], 2)
      rect(c, x + 5, 420, 19, 9, '#ece4d2', 1); text(c, n, x + 14.5, 424.8, 6.4, '#2c2c33', 600)
      for (let k = 0; k < 3; k++) rect(c, x + 7, 438 + k * 5, 15, 1.8, 'rgba(0,0,0,0.3)')
      circle(c, x + 24, 468, 1.8, '#e8e2d0')
    })
    pipe(c, 684, 324, 1080, 324, 6, '#8a5f4a'); pipe(c, 684, 342, 868, 342, 4, '#75858b')
    ladder(c, 980, 310, M)
    rect(c, 1042, 440, 14, 38, '#c23b2c', 5); rect(c, 1046, 434, 6, 7, '#2b2b30')
    rect(c, 906, 372, 44, 24, '#2f3a40', 2); text(c, 'BUNKS', 928, 380, 7.5, '#d7e2de'); text(c, 'ENGINE', 928, 389, 7.5, '#d7e2de')
    floor(c, b, '#2d383d')
  },
  medbay(c, b) {
    wall(c, b, '#6f908e', '#94b3ac', '#6d8d89')
    for (let y = 438; y < M - 10; y += 21) for (let x = b.x0 + 2; x < b.x1; x += 21) rect(c, x, y, 19.4, 19.4, `rgba(236,247,242,${0.16 + hash(x * 7 + y) * 0.1})`)
    rect(c, b.x0, 432, b.x1 - b.x0, 4, '#4d7a76')
    const plus = (x: number, y: number, r: number) => { rect(c, x - r, y - r * 0.34, r * 2, r * 0.68, '#4f9c74', 1.5); rect(c, x - r * 0.34, y - r, r * 0.68, r * 2, '#4f9c74', 1.5) }
    circle(c, 1330, 368, 21, '#e9f2ec'); plus(1330, 368, 13)
    for (const x of [1262, 1424]) {
      rect(c, x, 478, 112, 12, '#eef3ee', 5); rect(c, x + 2, 488, 108, 6, '#5d7f88'); rect(c, x + 4, 470, 26, 11, '#ffffff', 5)
      line(c, '#8b99a0', 3.4, x + 10, 494, x + 10, 519); line(c, '#8b99a0', 3.4, x + 102, 494, x + 102, 519)
    }
    rect(c, 1120, 400, 3, 3, '#fff')
    rect(c, 1232, 330, 62, 58, '#5f8284', 3); rect(c, 1236, 356, 54, 2.4, '#86a5a3'); jars(c, 1239, 356, 5, 10.4, 11); jars(c, 1239, 386, 5, 10.4, 27)
    line(c, '#8b99a0', 3, 1392, 310, 1392, 352, 1446, 372); c.fillStyle = '#dfe7e4'; c.beginPath(); c.ellipse(1452, 376, 20, 7, 0.2, 0, TAU); c.fill()
    rect(c, 1500, 410, 40, 30, '#26363c', 3)
    line(c, '#67d6a0', 1.4, 1504, 426, 1512, 426, 1515, 417, 1519, 434, 1523, 426, 1536, 426)
    line(c, '#8b99a0', 3, 1520, 440, 1520, 520)
    floor(c, b, '#486a69')
  },
  mess(c, b) {
    wall(c, b, '#7d5237', '#a87348', '#76492f')
    for (let y = 330; y < 520; y += 17) line(c, 'rgba(50,22,10,0.16)', 1.2, b.x0, y, b.x1, y)
    // Galley.
    rect(c, 1600, 398, 316, 68, '#e7dcc0'); for (let x = 1600; x < 1916; x += 17) for (let y = 398; y < 466; y += 17) { c.strokeStyle = 'rgba(120,90,60,0.22)'; c.lineWidth = 1; c.strokeRect(x, y, 17, 17) }
    rect(c, 1592, 400, 44, 122, '#c8d3cf', 5); rect(c, 1592, 446, 44, 2, '#8fa09c'); rect(c, 1629, 420, 3, 18, '#7c8a87'); rect(c, 1629, 456, 3, 26, '#7c8a87')
    for (let i = 0; i < 4; i++) { c.save(); c.translate(1604 + i * 7, 424 + (i % 2) * 24); c.rotate((hash(i) - 0.5) * 0.4); rect(c, -4, -5, 9, 10, ['#f3d36b', '#ef9a86', '#a9d2c8', '#f4efe4'][i]); c.restore() }
    rect(c, 1642, 466, 270, 7, '#d8c7a2'); rect(c, 1642, 473, 270, 50, '#8d5a3a')
    for (let i = 0; i < 5; i++) { rect(c, 1700 + i * 42, 478, 38, 40, '#9d6844', 2); rect(c, 1732 + i * 42, 494, 2.6, 9, '#e3c07a') }
    rect(c, 1646, 473, 48, 48, '#3d3a3c', 2); rect(c, 1651, 486, 38, 26, '#1d1a1c', 2); for (let i = 0; i < 4; i++) circle(c, 1655 + i * 10, 479.5, 2.2, '#d8c7a2')
    rect(c, 1642, 463, 56, 4, '#2b292c'); c.fillStyle = '#b9a98c'; c.beginPath(); c.moveTo(1650, 330); c.lineTo(1690, 330); c.lineTo(1706, 376); c.lineTo(1636, 376); c.fill()
    rect(c, 1812, 464, 52, 9, '#aab8ba', 2); line(c, '#c9d6d8', 3, 1838, 464, 1838, 448, 1828, 444)
    for (const y of [366, 392]) { rect(c, 1722, y, 178, 4, '#5f3a22'); }
    jars(c, 1726, 366, 6, 13, 61)
    for (let i = 0; i < 4; i++) { const x = 1724 + i * 17; line(c, '#3a2a22', 1.4, x, 396, x, 404); circle(c, x, 411 + (i % 2) * 2, 7.5 - (i % 2) * 1.5, ['#b5653a', '#494549', '#c98a4b', '#494549'][i]) }
    // Mess.
    stars(c, 2060, 336, 300, 78, 5); c.strokeStyle = '#5f3a22'; c.lineWidth = 6; c.beginPath(); c.roundRect(2060, 336, 300, 78, 6); c.stroke(); line(c, '#5f3a22', 4, 2210, 336, 2210, 414)
    rect(c, 1960, 474, 66, 48, '#6b3f27', 2); rect(c, 1964, 480, 58, 18, '#4f2d1b'); rect(c, 1964, 501, 58, 18, '#4f2d1b'); for (let i = 0; i < 13; i++) rect(c, 1967 + i * 4, 482, 3, 15, ['#c9553d', '#e0b04a', '#4d8a8c', '#e9ddc4', '#6b5a8e'][i % 5])
    rect(c, 1934, 326, 14, 46, '#8a4a34', 3); text(c, 'EAT', 1941, 336, 6, '#f1dfb6'); text(c, 'WASH', 1941, 349, 5, '#f1dfb6'); text(c, 'NAP', 1941, 362, 6, '#f1dfb6')
    floor(c, b, '#57341f')
  },
  fore(c, b) {
    wall(c, b, '#46566a', '#64768a', '#41516a', 59)
    porthole(c, 2502, 386, 20, 77)
    ladder(c, 2580, 310, M)
    line(c, '#8a6a4c', 4, 2624, 396, 2692, 396)
    for (const [x, col] of [[2634, '#8f69aa'], [2654, '#3f5c86'], [2676, '#c8693f']] as const) { line(c, '#ddd', 1.6, x, 396, x, 402); c.fillStyle = col; c.beginPath(); c.moveTo(x - 4, 402); c.lineTo(x + 5, 402); c.lineTo(x + 11, 458); c.lineTo(x - 10, 458); c.fill() }
    pipe(c, 2464, 324, 2700, 324, 5, '#7d6a5a')
    floor(c, b, '#2f3b4c')
  },
  seeds(c, b) {
    // Ava's seed room: pots, packets, trays, and one tray that gets special treatment.
    wall(c, b, '#6d8467', '#8fa47c', '#6c805f', 0)
    for (let x = b.x0 + 18; x < b.x1; x += 36) for (let y = 330; y < 450; y += 30) { const k = (Math.round((x - b.x0) / 36) + Math.round((y - 330) / 30)) % 2; if (k) { c.fillStyle = 'rgba(94,120,80,0.2)'; c.beginPath(); c.ellipse(x, y, 5, 9, 0.5, 0, TAU); c.fill(); c.beginPath(); c.ellipse(x + 8, y - 2, 5, 9, -0.5, 0, TAU); c.fill() } }
    rect(c, b.x0, 456, b.x1 - b.x0, 74, '#74886a'); rect(c, b.x0, 454, b.x1 - b.x0, 4, '#dfe3c8')
    // What she noticed about the warm one, pinned up: the same from either end.
    c.save(); c.translate(2858, 372); c.rotate(-0.02)
    rect(c, -66, -36, 132, 76, 'rgba(0,0,0,0.18)'); rect(c, -68, -38, 132, 76, '#f6f1e0')
    const pulse = [3, 8, 5, 12, 6, 15, 6, 12, 5, 8, 3]
    pulse.forEach((h, i) => line(c, '#4d7d5c', 2.2, -56 + i * 10.8, -6 - h, -56 + i * 10.8, -6 + h))
    text(c, 'same both ways!', -2, 24, 11, '#b5533c', 400)
    circle(c, -62, -32, 2.6, '#c9553d'); circle(c, 58, -32, 2.6, '#c9553d')
    c.restore()
    rect(c, 2766, 470, 220, 7, '#b98a5a'); rect(c, 2774, 477, 6, 50, '#8d6542'); rect(c, 2972, 477, 6, 50, '#8d6542'); rect(c, 2776, 504, 200, 4, '#a07549')
    for (let i = 0; i < 5; i++) { const x = 2790 + i * 24; c.fillStyle = '#c36f45'; c.beginPath(); c.moveTo(x - 8, 456); c.lineTo(x + 8, 456); c.lineTo(x + 5.5, 470); c.lineTo(x - 5.5, 470); c.fill(); rect(c, x - 9, 454, 18, 4, '#d98a5e'); leafy(c, x - 9, 436, 18, 20, 200 + i * 9, ['#5c9a5f', '#79b06a']) }
    rect(c, 2920, 455, 50, 15, '#6f4d35', 2); for (let i = 0; i < 6; i++) { line(c, '#7fb56a', 1.6, 2925 + i * 8, 456, 2925 + i * 8, 448); circle(c, 2923.6 + i * 8, 447, 2, '#9ccc7e'); circle(c, 2926.6 + i * 8, 447, 2, '#9ccc7e') }
    for (let i = 0; i < 6; i++) { const x = 2790 + i * 30; c.save(); c.translate(x, 504); c.rotate((hash(i * 3) - 0.5) * 0.14); rect(c, -8, -18, 16, 18, '#a8b0a6', 2); c.restore() }
    for (const y of [352, 386]) rect(c, 3156, y, 74, 3.6, '#8d6542')
    for (let i = 0; i < 7; i++) rect(c, 3160 + i * 9.6, 336, 8, 16, ['#f0c95b', '#e58f7b', '#a4c6b8', '#f1ead6', '#c9a3d6', '#e8a24f', '#9cbf6b'][i], 1)
    jars(c, 3161, 386, 5, 13.4, 33)
    // The tray under the lamp.
    rect(c, 3032, 476, 6, 50, '#8d6542'); rect(c, 3122, 476, 6, 50, '#8d6542'); rect(c, 3024, 470, 112, 7, '#b98a5a')
    rect(c, 3040, 458, 80, 13, '#7b5438', 2); c.fillStyle = '#4b3326'; c.beginPath(); c.ellipse(3080, 459, 37, 4.4, 0, 0, TAU); c.fill()
    line(c, '#7c8a72', 3, 3140, 470, 3140, 388, 3102, 380); c.fillStyle = '#d8735a'; c.beginPath(); c.moveTo(3068, 380); c.lineTo(3110, 380); c.lineTo(3118, 394); c.lineTo(3060, 394); c.fill()
    rect(c, 2998, 496, 26, 4, '#a5583f', 2); line(c, '#8d6542', 3, 3003, 500, 3001, 522); line(c, '#8d6542', 3, 3019, 500, 3021, 522)
    floor(c, b, '#5d6f52')
  },
  bunks(c, b) {
    wall(c, b, '#4b3a55', '#6d5672', '#43344e', 90)
    ladder(c, 980, 40, U)
    for (const [x, tone] of [[1052, '#4a8f96'], [1238, '#c8693f']] as const) {
      rect(c, x - 6, 78, 5, 163, '#8d6a4e'); rect(c, x + 162, 78, 5, 163, '#8d6a4e')
      for (const y of [142, 218]) {
        rect(c, x - 2, y - 46, 164, 50, 'rgba(20,10,28,0.45)')
        rect(c, x - 4, y + 3, 168, 7, '#8d6a4e'); rect(c, x, y - 6, 160, 10, '#e9dfd0', 4); rect(c, x + 4, y - 13, 30, 11, '#fbf5ea', 5)
        rect(c, x + 120, y - 42, 30, 19, '#33263c', 1); rect(c, x + 122, y - 40, 26, 15, hash(x + y) > 0.5 ? '#d9b48a' : '#8fb7c4')
      }
      rect(c, x - 2, 78, 164, 4, tone)
      line(c, '#a98662', 2.6, x + 150, 84, x + 150, 228)
    }
    cable(c, 940, 62, 1230, 62, 26, '#2c2032', 1.4); cable(c, 1230, 62, 1660, 62, 34, '#2c2032', 1.4)
    porthole(c, 1470, 126, 24, 31)
    rect(c, 1568, 116, 34, 124, '#7c6a86', 3); rect(c, 1604, 116, 34, 124, '#6f8c93', 3); circle(c, 1596, 180, 2, '#eee'); circle(c, 1632, 180, 2, '#eee')
    rect(c, 1420, 214, 34, 27, '#8d6a4e', 2); rect(c, 1424, 220, 26, 8, '#6d4f39')
    c.fillStyle = '#8f4a52'; c.beginPath(); c.ellipse(1440, 243, 0, 0, 0, 0, TAU); c.fill()
    floor(c, b, '#33263c')
    rect(c, 1010, U - 10, 420, 4, '#a3605c', 2)
  },
  bridge(c, b) {
    wall(c, b, '#26334b', '#3a4c69', '#24314a', 0)
    stars(c, 1960, 58, 540, 104, 13, 10)
    // The moon they came from.
    c.save(); c.beginPath(); c.roundRect(1960, 58, 540, 104, 10); c.clip()
    const g = c.createRadialGradient(2392, 150, 10, 2410, 168, 88); g.addColorStop(0, '#e6d8c6'); g.addColorStop(0.7, '#a58f8c'); g.addColorStop(1, '#5d4d5f')
    c.fillStyle = g; c.beginPath(); c.arc(2410, 168, 80, 0, TAU); c.fill()
    for (let i = 0; i < 12; i++) circle(c, 2350 + hash(i * 3) * 110, 104 + hash(i * 3 + 1) * 60, 2 + hash(i * 7) * 7, 'rgba(70,50,66,0.25)')
    c.restore()
    for (const x of [1960, 2095, 2230, 2365, 2500]) rect(c, x - 3, 56, 6, 108, '#5a6c8c')
    c.strokeStyle = '#5a6c8c'; c.lineWidth = 6; c.beginPath(); c.roundRect(1960, 58, 540, 104, 10); c.stroke()
    rect(c, 1722, 84, 92, 60, '#1a2438', 3); c.strokeStyle = '#6fd0c8'; c.lineWidth = 1; for (let i = 1; i < 4; i++) { c.beginPath(); c.ellipse(1768, 114, i * 13, i * 7, 0, 0, TAU); c.stroke() } circle(c, 1768, 114, 3, '#ffd27a'); circle(c, 1794, 114, 2, '#6fd0c8')
    ladder(c, 2580, 150, U)
    floor(c, b, '#1b2538')
  },
  engine(c, b) {
    wall(c, b, '#37413f', '#4f5c57', '#323b39', 0)
    for (let x = 400; x < 1240; x += 105) { rect(c, x, b.y0, 12, 240, '#3a4643'); for (let y = 604; y < 820; y += 26) circle(c, x + 6, y, 1.7, '#7e8a84') }
    // Turbine behind everything.
    circle(c, 735, 756, 66, '#2a3331'); c.strokeStyle = '#8a6a48'; c.lineWidth = 7; c.beginPath(); c.arc(735, 756, 62, 0, TAU); c.stroke()
    pipe(c, 380, 606, 1240, 606, 7, '#8a5a40'); pipe(c, 380, 624, 1240, 624, 4.5, '#5f7f84'); pipe(c, 946, 606, 946, 820, 6, '#8a5a40'); pipe(c, 560, 624, 560, 800, 4.5, '#5f7f84')
    ladder(c, 980, 590, L)
    rect(c, 396, 604, 58, 84, '#5c665f', 3); stripes(c, 396, 604, 58, 9); rect(c, 402, 618, 46, 64, '#1d2422', 2)
    rect(c, 1110, 776, 116, 7, '#9a7350'); rect(c, 1116, 783, 6, 38, '#6e5138'); rect(c, 1212, 783, 6, 38, '#6e5138')
    rect(c, 1120, 690, 96, 58, '#5a4634', 2); for (let i = 0; i < 6; i++) { line(c, '#c4ccc8', 2.6, 1130 + i * 15, 698, 1130 + i * 15, 718 + (i % 3) * 8); circle(c, 1130 + i * 15, 700, 3.4, ['#c4ccc8', '#c23b2c', '#d9a62e'][i % 3]) }
    for (let i = 0; i < 4; i++) gauge(c, 480 + i * 24, 652, 8.5, -2.4 + i * 0.8)
    stripes(c, 380, L - 9, 860, 9)
    rect(c, b.x0, L - 10, b.x1 - b.x0, 1.4, 'rgba(255,255,255,0.18)')
  },
  cargo(c, b) {
    wall(c, b, '#4d453c', '#665b4e', '#453d35', 59)
    pipe(c, 1264, 602, 2040, 602, 4, '#6f7d86')
    line(c, '#c9a13b', 6, 1290, 616, 1490, 616); line(c, '#8b8f96', 2, 1400, 616, 1400, 672); line(c, '#c9a13b', 4, 1400, 672, 1408, 680, 1400, 688, 1394, 684)
    const crate = (x: number, y: number, w: number, h: number, fill: string, dark: string, label: string) => {
      rect(c, x, y, w, h, fill)
      for (let i = x + 8; i < x + w - 6; i += 16) rect(c, i, y + 5, 7, h - 10, dark)
      text(c, label, x + w / 2, y + h / 2, 22, 'rgba(255,240,215,0.5)', 700)
    }
    crate(1500, 668, 320, 84, '#7a6a4a', '#6b5d40', 'TEA')
    rect(c, 1290, 770, 70, 52, '#a98552', 2); line(c, '#7d5f38', 3, 1290, 770, 1360, 822); line(c, '#7d5f38', 3, 1360, 770, 1290, 822); rect(c, 1366, 792, 44, 30, '#8f6f45', 2)
    rect(c, 1900, 778, 60, 44, '#a98552', 2); line(c, '#7d5f38', 3, 1900, 778, 1960, 822); line(c, '#7d5f38', 3, 1960, 778, 1900, 822)
    floor(c, b, '#332d27')
  },
  garden(c, b) {
    wall(c, b, '#28493f', '#3f6b56', '#27463a', 0)
    for (let x = 2064; x < 2960; x += 56) { line(c, 'rgba(190,230,205,0.2)', 2, x, 590, x, 800) }
    for (const y of [640, 700, 760]) line(c, 'rgba(190,230,205,0.16)', 1.6, 2064, y, 2960, y)
    for (const x of [2170, 2390, 2690, 2880]) { rect(c, x - 44, 598, 88, 8, '#d9d2e2', 3); rect(c, x - 40, 606, 80, 3, '#ffb8e6'); line(c, '#8b99a0', 1.6, x - 30, 590, x - 30, 598); line(c, '#8b99a0', 1.6, x + 30, 590, x + 30, 598) }
    ladder(c, 2580, 590, L)
    leafy(c, 2070, 640, 100, 150, 3, ['#2f5b41', '#386a4b', '#2a5240'])
    leafy(c, 2460, 660, 90, 130, 8, ['#2f5b41', '#386a4b', '#2a5240'])
    leafy(c, 2800, 630, 150, 160, 12, ['#2f5b41', '#386a4b', '#2a5240'])
    // Pond.
    rect(c, 2640, 806, 130, 16, '#6d7d78', 5); rect(c, 2646, 804, 118, 7, '#5fb3b8', 3)
    for (const [x, w] of [[2076, 190], [2300, 230], [2790, 160]] as const) { rect(c, x, 800, w, 22, '#8a5f42', 3); rect(c, x + 4, 797, w - 8, 7, '#3a2a22', 3) }
    floor(c, b, '#243a30')
  },
}

/** Furniture in front of people: the mess table and the bridge consoles. */
export const paintParty = (c: Ctx) => {
  const tones = ['#e8655a', '#f3c65b', '#7fc3a8', '#8fa8e0', '#e79ac0']
  for (const [x0, x1] of [[1920, 2180], [2180, 2438]]) {
    cable(c, x0, 322, x1, 322, 44, '#4b2a1a', 1.2)
    for (let i = 1; i < 10; i++) { const u = i / 10, x = lerp(x0, x1, u), y = 322 + 44 * 2 * u * (1 - u); c.fillStyle = tones[i % 5]; c.beginPath(); c.moveTo(x - 7, y); c.lineTo(x + 7, y); c.lineTo(x, y + 14); c.fill() }
  }
  for (const [x, y, i] of [[2050, 372, 0], [2180, 380, 1], [2308, 370, 2], [2412, 380, 3]] as const) {
    line(c, '#4b2a1a', 1, x, 311, x, y - 13)
    c.fillStyle = tones[i]; c.beginPath(); c.ellipse(x, y, 13, 14, 0, 0, TAU); c.fill()
    c.strokeStyle = 'rgba(255,255,255,0.35)'; c.lineWidth = 1; for (const k of [-6, 0, 6]) { c.beginPath(); c.ellipse(x, y + k, 13 * Math.sqrt(1 - (k / 14) ** 2), 2, 0, 0, Math.PI); c.stroke() }
  }
  paintFront(c, 'mess')
  // Otto's cake, half gone, and everybody's cups.
  rect(c, 2196, 478, 52, 3.4, '#f4efe4', 1); rect(c, 2202, 462, 40, 16, '#e8c48c', 2); rect(c, 2202, 459, 40, 6, '#f6c9cf', 2)
  for (let i = 0; i < 5; i++) rect(c, 2207 + i * 7.4, 450, 2, 9, tones[i])
  for (const [x, i] of [[2112, 0], [2134, 1], [2160, 2], [2276, 3], [2300, 4], [2330, 1]] as const) { rect(c, x, 472, 7.4, 10, tones[i], 1); rect(c, x, 472, 7.4, 2, '#fff6e4', 1) }
}
export const paintFront = (c: Ctx, id: RoomId) => {
  if (id === 'mess') {
    rect(c, 2084, 482, 276, 8, '#c98f5a', 3); rect(c, 2084, 488, 276, 3, '#8d5a34')
    for (const x of [2100, 2336]) { rect(c, x, 490, 9, 38, '#8d5a34') }
    for (const x of [2132, 2222, 2300]) { rect(c, x - 16, 508, 34, 5, '#7a4a2c', 2); rect(c, x - 12, 512, 4, 17, '#63391f'); rect(c, x + 10, 512, 4, 17, '#63391f') }
  }
  if (id === 'bridge') for (const x of [1850, 2076, 2310]) {
    c.fillStyle = '#2a3852'; c.beginPath(); c.moveTo(x, U); c.lineTo(x + 6, 200); c.lineTo(x + 98, 200); c.lineTo(x + 108, U); c.fill()
    rect(c, x - 2, 194, 108, 8, '#5a6c8c', 3)
    rect(c, x + 14, 208, 34, 18, '#142030', 2); rect(c, x + 54, 208, 34, 18, '#142030', 2)
    for (let i = 0; i < 7; i++) circle(c, x + 16 + i * 12, 234, 2, ['#e8c15a', '#d85b3f', '#7fc38a'][i % 3])
  }
}

/** The two shut containers, which are solid and so are drawn over the walls. */
export const paintCrates = (c: Ctx) => crates.forEach((b, i) => {
  const w = b.x1 - b.x0, h = b.y1 - b.y0
  rect(c, b.x0, b.y0, w, h, ['#9a4f3a', '#4d7d74'][i])
  for (let x = b.x0 + 8; x < b.x1 - 6; x += 16) rect(c, x, b.y0 + 5, 7, h - 10, ['#87432f', '#416b63'][i])
  text(c, ['TOOLS', 'MILK'][i], (b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2, 24, 'rgba(255,240,215,0.5)', 700)
})

/** Leaves the creature can hide behind, drawn over it. */
export const paintLeaves = (c: Ctx, b: Box, seed: number) => leafy(c, b.x0 - 6, b.y0, b.x1 - b.x0 + 12, b.y1 - b.y0, seed, ['#3f8055', '#4f9562', '#376f4c', '#62a86b', '#2f6145'])

export const paintMachines = (c: Ctx) => machines.forEach((m, i) => {
  rect(c, m.x0, m.y0, m.x1 - m.x0, m.y1 - m.y0, ['#59655f', '#6b5140', '#7a8580'][i], 3)
  rect(c, m.x0, m.y0, m.x1 - m.x0, 3, 'rgba(255,255,255,0.2)', 2)
  if (i === 0) for (let x = m.x0 + 16; x < m.x1 - 20; x += 44) { rect(c, x, m.y0 + 14, 30, 42, '#3a4541', 3); for (let k = 0; k < 5; k++) rect(c, x + 4, m.y0 + 19 + k * 7, 22, 2.6, '#252d2a') }
  if (i === 1) for (let k = 0; k < 3; k++) rect(c, m.x0 - 3, m.y0 + 14 + k * 22, m.x1 - m.x0 + 6, 5, '#8b6a52', 2)
})

export const paintRoom = (c: Ctx, id: RoomId) => {
  const b = rooms[id]
  c.save()
  c.beginPath(); c.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); c.clip()
  paint[id](c, b)
  if (id === 'engine') paintMachines(c)
  // Corners gather shadow.
  const w = b.x1 - b.x0, h = b.y1 - b.y0
  for (const [x0, y0, x1, y1] of [[b.x0, 0, b.x0 + 46, 0], [b.x1, 0, b.x1 - 46, 0], [0, b.y0, 0, b.y0 + 40], [0, b.y1, 0, b.y1 - 34]]) {
    const g = c.createLinearGradient(x0, y0, x1, y1)
    g.addColorStop(0, 'rgba(8,6,16,0.42)'); g.addColorStop(1, 'rgba(8,6,16,0)')
    c.fillStyle = g; c.fillRect(b.x0, b.y0, w, h)
  }
  // A little wear.
  for (let i = 0; i < w * h / 900; i++) {
    const x = b.x0 + hash(i * 3 + w) * w, y = b.y0 + hash(i * 3 + 1 + w) * h
    c.fillStyle = hash(i) > 0.5 ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.05)'
    c.fillRect(x, y, lerp(2, 26, hash(i * 5) ** 3), lerp(1, 5, hash(i * 7) ** 2))
  }
  c.restore()
}
