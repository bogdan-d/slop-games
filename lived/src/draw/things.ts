// Things that were broken, the gaps they came through, and the small physics around them.
import { nearestHand } from '../creature.ts'
import { TAU, clamp, hash, lerp, mod, noise, smooth } from '../math.ts'
import type { Vec } from '../math.ts'
import { L, M, gapIds, gapOf } from '../ship.ts'
import type { GapId } from '../ship.ts'
import type { Flare, Thing, World } from '../world.ts'
import { drawItem, drawSmash } from './items.ts'

type Ctx = CanvasRenderingContext2D

/** `t` above 1 means "about to start": still fully broken. */
export const drawThing = (ctx: Ctx, glow: Ctx, w: World, thing: Thing) => {
  const th = thing.t > 1 ? { ...thing, t: 1 } : thing, t = th.t
  switch (th.kind) {
    case 'smash': return drawSmash(ctx, th.item!, th.x, th.y, th.fx, th.fy, t, th.seed)
    case 'tip': {
      const u = smooth(t), side = th.angle < 0 ? -1 : 1
      return drawItem(ctx, th.item!, lerp(th.x, th.fx, u), lerp(th.y, th.fy, u) - Math.sin(u * Math.PI) * 9, side * u * Math.PI * 0.5)
    }
    case 'scratch': return drawScratch(ctx, th)
    case 'flower': return drawFlower(ctx, glow, th, w)
    case 'blanket': return drawBlanket(ctx, th)
    case 'coupling': return drawCoupling(ctx, glow, th, w)
    case 'drop': return
  }
}

const drawScratch = (ctx: Ctx, th: Thing) => {
  if (th.t <= 0) return
  ctx.save()
  ctx.translate(th.x, th.y); ctx.rotate(th.angle)
  ctx.lineCap = 'round'
  for (let i = 0; i < 4; i++) {
    const y = (i - 1.5) * 7 + hash(th.seed + i) * 2, from = -27 + hash(th.seed + i * 3) * 8, to = lerp(from, 27 - hash(th.seed + i * 5) * 9, clamp(th.t * 1.5 - i * 0.14))
    if (to - from < 0.5) continue
    ctx.strokeStyle = 'rgba(12,8,10,0.75)'; ctx.lineWidth = 2.6
    ctx.beginPath(); ctx.moveTo(from, y); ctx.quadraticCurveTo(0, y + 3, to, y); ctx.stroke()
    ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 0.9
    ctx.beginPath(); ctx.moveTo(from, y + 1.6); ctx.quadraticCurveTo(0, y + 4.6, to, y + 1.6); ctx.stroke()
  }
  ctx.restore()
}

const PETALS = ['#ff8fb0', '#ffd36e', '#c69bff', '#ff9d6b', '#f4f0ff', '#8fd3ff']
/** One flower, `t` from standing (0) to trodden flat with its petals on the ground (1). */
export const drawBloom = (ctx: Ctx, x: number, y: number, h: number, seed: number, t: number, time: number) => {
  const flat = smooth(t), way = hash(seed + 1) > 0.5 ? 1 : -1, up = 1 - flat
  const sway = noise(time * 0.7 + seed, 2) * h * 0.09 * up
  const tip: Vec = { x: x + lerp(way * 3, way * h * 0.85, flat) + sway, y: y - lerp(h, 2.5, flat) }
  const k = h / 34
  ctx.strokeStyle = '#5a9f62'; ctx.lineWidth = 1.7 * k; ctx.lineCap = 'round'
  ctx.beginPath(); ctx.moveTo(x, y)
  ctx.quadraticCurveTo(x + lerp(-way * 2, way * 7 * k, flat), y - lerp(h * 0.6, 9 * k, flat), tip.x, tip.y); ctx.stroke()
  for (const at of [0.35, 0.6]) {
    ctx.save(); ctx.translate(lerp(x, tip.x, at), lerp(y, tip.y, at)); ctx.rotate(-Math.PI / 2 + (at > 0.5 ? 1 : -1) * lerp(0.9, 1.6, flat)); ctx.scale(k, k)
    ctx.fillStyle = '#6cb873'
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(5, -3, 11, 0); ctx.quadraticCurveTo(5, 3, 0, 0); ctx.fill(); ctx.restore()
  }
  const r = (4 + hash(seed + 3) * 3) * k
  for (let i = 0; i < 6; i++) {
    // Each petal finds its own way back.
    const a = i / 6 * TAU + seed, off = clamp(flat * 1.6 - hash(seed + i * 3) * 0.6)
    const px = lerp(tip.x + Math.cos(a) * r, x + (hash(seed + i * 7) - 0.5) * h * 2, off), py = lerp(tip.y + Math.sin(a) * r, y - 1, off) - Math.sin(off * Math.PI) * h * 0.5
    ctx.fillStyle = PETALS[Math.floor(hash(seed + 2) * PETALS.length)]
    ctx.beginPath(); ctx.ellipse(px, py, r * 0.85, r * lerp(0.55, 0.24, off), a * (1 - off) + off * hash(i) * 2, 0, TAU); ctx.fill()
  }
  ctx.fillStyle = '#fff3c4'; ctx.beginPath(); ctx.arc(tip.x, tip.y, r * 0.42, 0, TAU); ctx.fill()
}
const drawFlower = (ctx: Ctx, glow: Ctx, th: Thing, w: World) => {
  drawBloom(ctx, th.x, th.y, 22 + hash(th.seed) * 30, th.seed, th.t, w.time)
  if (th.going && th.t > 0) { glow.fillStyle = `rgba(255,240,190,${0.3 * Math.sin(th.t * Math.PI)})`; glow.beginPath(); glow.arc(th.x, th.y - 20 * (1 - th.t), 8, 0, TAU); glow.fill() }
}

const drawBlanket = (ctx: Ctx, th: Thing) => {
  // Four corners travel from a heap on the floor to a sleeper.
  const u = smooth(th.t)
  const at = (hx: number, hy: number, k: number): Vec => {
    const v = clamp(u * 1.5 - k * 0.5)
    return { x: lerp(th.x + hx, th.fx + (hash(th.seed + k * 9) - 0.5) * 44, v), y: lerp(th.y + hy, th.fy - 3 - hash(th.seed + k * 5) * 9, v) - Math.sin(v * Math.PI) * 16 }
  }
  const a = at(-58, -14, 0), b = at(0, -19, 0.3), c = at(56, -13, 0.6), d = at(60, 3, 1), e = at(-56, 3, 0.8)
  ctx.fillStyle = '#c9705a'
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.quadraticCurveTo(b.x, b.y, c.x, c.y); ctx.lineTo(d.x, d.y); ctx.quadraticCurveTo((d.x + e.x) / 2, (d.y + e.y) / 2 + 4, e.x, e.y); ctx.closePath(); ctx.fill()
  ctx.strokeStyle = '#eec7a0'; ctx.lineWidth = 2
  for (const k of [0.25, 0.5, 0.75]) { ctx.beginPath(); ctx.moveTo(lerp(a.x, c.x, k), lerp(a.y, c.y, k) - 2); ctx.lineTo(lerp(e.x, d.x, k), lerp(e.y, d.y, k)); ctx.stroke() }
}

const drawCoupling = (ctx: Ctx, glow: Ctx, th: Thing, w: World) => {
  const u = smooth(th.t)
  for (const side of [1, -1]) {
    for (let i = 0; i < 4; i++) {
      const y0 = th.y + side * 30, x0 = th.x - 15 + i * 10
      const x1 = x0 + (hash(th.seed + i + side) - 0.5) * 34 * u, y1 = th.y + side * lerp(2, 17 + hash(th.seed + i * 3) * 8, u)
      ctx.strokeStyle = ['#d85b3f', '#e8c15a', '#5f9ab0', '#7fc38a'][i]; ctx.lineWidth = 3.4; ctx.lineCap = 'round'
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(x0, (y0 + y1) / 2, x1, y1); ctx.stroke()
    }
    ctx.fillStyle = '#c7cdd0'; ctx.fillRect(th.x - 19, th.y + side * lerp(0, 19, u) - (side > 0 ? 0 : 6), 38, 6)
  }
  if (th.t > 0.05) {
    // Loose ends spit now and then.
    const beat = Math.floor(w.clock * 7), hot = hash(beat) > 0.72 ? 1 : 0
    if (hot) for (let i = 0; i < 5; i++) {
      const a = hash(beat + i * 3) * TAU, r = 6 + hash(beat + i * 7) * 16
      glow.strokeStyle = 'rgba(190,225,255,0.9)'; glow.lineWidth = 1.2
      glow.beginPath(); glow.moveTo(th.x + Math.cos(a) * 4, th.y + Math.sin(a) * 4); glow.lineTo(th.x + Math.cos(a) * r, th.y + Math.sin(a) * r); glow.stroke()
    }
  } else { glow.fillStyle = 'rgba(160,235,255,0.5)'; glow.fillRect(th.x - 17, th.y - 1.5, 34, 3) }
}

/** Blood. On a surface it is a splash; on its way to the hands it is a bead of light. */
export const drawDrop = (ctx: Ctx, glow: Ctx, w: World, th: Thing) => {
  if (th.t <= 0) return
  const u = 1 - th.t
  if (u <= 0) {
    ctx.save(); ctx.translate(th.x, th.y); ctx.rotate(th.angle + Math.PI / 2)
    ctx.fillStyle = th.locked ? '#4a0f16' : '#a80e1c'
    ctx.beginPath(); ctx.ellipse(0, 0, 7.5 + hash(th.seed) * 3, 2.7, 0, 0, TAU); ctx.fill()
    for (let i = 0; i < 3; i++) { ctx.beginPath(); ctx.ellipse((hash(th.seed + i) - 0.5) * 32, -hash(th.seed + i * 3) * 2, 1.7, 1.1, 0, 0, TAU); ctx.fill() }
    // Dull until it is wanted.
    if (th.locked) return ctx.restore()
    ctx.fillStyle = '#e2394a'; ctx.beginPath(); ctx.ellipse(-2, -0.8, 3.4, 0.9, 0, 0, TAU); ctx.fill()
    ctx.restore()
    let seen = 0.3 + 0.1 * Math.sin(w.time * 2 + th.seed)
    for (const r of w.rings) seen += 0.9 * clamp(1 - Math.abs(Math.hypot(th.x - r.x, th.y - r.y) - r.age * 520) / 90) * clamp(1.4 - r.age)
    glow.fillStyle = `rgba(255,70,84,${clamp(seen)})`
    glow.beginPath(); glow.arc(th.x + Math.cos(th.angle) * 1.5, th.y + Math.sin(th.angle) * 1.5, 2.1, 0, TAU); glow.fill()
    return
  }
  const hand = nearestHand(w.creature, th.x, th.y), k = smooth(u)
  const bow = Math.sin(k * Math.PI) * 22
  const x = lerp(th.x, hand.x, k) + Math.cos(th.angle) * bow, y = lerp(th.y, hand.y, k) + Math.sin(th.angle) * bow
  const r = lerp(4.6, 2.2, k)
  ctx.fillStyle = '#d3162a'; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill()
  glow.fillStyle = 'rgba(255,60,76,0.75)'; glow.beginPath(); glow.arc(x, y, r * 0.8, 0, TAU); glow.fill()
}

export const drawGaps = (ctx: Ctx, w: World) => { for (const id of gapIds) drawGap(ctx, id, w.gaps[id]) }

const drawGap = (ctx: Ctx, id: GapId, t: number) => {
  const g = gapOf(id), wide = g.x1 - g.x0, tall = g.y1 - g.y0, upright = !g.flat
  const cx = (g.x0 + g.x1) / 2, cy = (g.y0 + g.y1) / 2
  // The pieces were thrown towards the side the creature will come from.
  const thrown = g.from
  if (thrown === undefined) return drawDoor(ctx, id, t)
  if (id === 'medWindow') {
    // A window seen edge-on: panes when whole, a fan of splinters when not.
    ctx.fillStyle = '#76808f'; ctx.fillRect(g.x0, g.y0 - 3, wide, 5); ctx.fillRect(g.x0, g.y1 - 2, wide, 5)
    const n = 15, u = 1 - (1 - t) ** 2, floor = M
    for (let i = 0; i < n; i++) {
      const y = lerp(g.y0, g.y1, (i + 0.5) / n), far = 24 + hash(i * 3 + tall) * 120
      const stay = i < 2 || i > n - 2
      const px = stay ? cx : cx + thrown * far * u, py = stay ? y : lerp(y, floor - 1.5, u * u) - Math.sin(u * Math.PI) * 26 * hash(i)
      ctx.save(); ctx.translate(px, py); ctx.rotate((stay ? 0.12 : u) * (hash(i * 7) - 0.5) * 9)
      ctx.fillStyle = 'rgba(196,230,240,0.72)'
      const half = tall / n * 0.62
      ctx.beginPath(); ctx.moveTo(-2.4, -half); ctx.lineTo(2.6, -half * 0.5); ctx.lineTo(1.4 + t * 3, half); ctx.lineTo(-2.4 - t * 2, half * 0.6); ctx.fill()
      ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.fillRect(-0.6, -half * 0.7, 1, half * 1.2)
      ctx.restore()
    }
    return
  }
  const grate = g.glass === true, open = smooth(t) * 1.25
  ctx.save()
  // Work in a frame where the panel lies along x and `thrown` is up or down.
  const along = upright ? tall : wide
  const at = id === 'medFloor' ? g.y0 + 3 : id === 'galleyFloor' ? g.y1 - 3 : cy
  ctx.translate(cx, upright ? cy : at); if (upright) ctx.rotate(Math.PI / 2)
  const away = upright ? -thrown : thrown
  for (const side of [1, -1]) {
    ctx.save()
    ctx.translate(side * along / 2, 0); ctx.scale(-side, 1); ctx.rotate(away * open)
    const half = along / 2 + 0.6, thick = along < 26 ? 2.2 : 4
    ctx.fillStyle = grate ? '#9aa3ab' : '#8b7f72'
    ctx.beginPath(); ctx.moveTo(0, -thick / 2)
    const teeth = 4
    for (let i = 0; i <= teeth; i++) ctx.lineTo(half - (t > 0.02 ? (hash(i * 5 + along + side) * half * 0.35) * smooth(t) : 0), -thick / 2 + (i / teeth) * thick)
    ctx.lineTo(0, thick / 2); ctx.fill()
    ctx.fillStyle = 'rgba(255,255,255,0.3)'; ctx.fillRect(0, -thick / 2, half * 0.8, thick * 0.25)
    if (grate) { ctx.fillStyle = '#23262d'; for (let x = 3; x < half - 2; x += Math.max(4, along / 9)) ctx.fillRect(x, -thick / 2, Math.max(1.4, along / 30), thick) }
    ctx.restore()
  }
  ctx.restore()
}

const drawDoor = (ctx: Ctx, id: GapId, open: number) => {
  const g = gapOf(id), wide = g.x1 - g.x0, tall = g.y1 - g.y0
  if (id === 'damper') {
    for (let i = 0; i < 3; i++) { ctx.save(); ctx.translate((g.x0 + g.x1) / 2, g.y0 + tall * (i + 0.5) / 3); ctx.rotate(lerp(Math.PI / 2, 0.1, smooth(open))); ctx.fillStyle = '#b9a98c'; ctx.fillRect(-6.5, -1.3, 13, 2.6); ctx.restore() }
    return
  }
  const shut = 1 - smooth(open)
  if (shut < 0.01) return
  const heavy = id === 'bulkhead'
  ctx.save()
  ctx.beginPath(); ctx.rect(g.x0, g.y0, wide, tall); ctx.clip()
  if (!g.flat) {
    const y = g.y0 - tall * (1 - shut)
    ctx.fillStyle = heavy ? '#7c4a38' : '#66758a'; ctx.fillRect(g.x0 + 4, y, wide - 8, tall)
    ctx.fillStyle = heavy ? '#d9a62e' : '#8fa0b5'; ctx.fillRect(g.x0 + 4, y + tall - 13, wide - 8, 5)
    ctx.fillStyle = 'rgba(255,255,255,0.25)'; ctx.fillRect(g.x0 + 5, y, 2, tall)
    if (heavy) { ctx.fillStyle = '#d9a62e'; ctx.beginPath(); ctx.arc((g.x0 + g.x1) / 2, y + tall / 2, 6, 0, TAU); ctx.fill() }
  } else {
    ctx.globalAlpha = shut; ctx.fillStyle = '#12151f'; ctx.fillRect(g.x0, g.y0 + 6, wide, tall); ctx.globalAlpha = 1
    ctx.fillStyle = '#66758a'; ctx.fillRect(g.x0 - wide * (1 - shut), g.y0, wide, 8)
    ctx.fillStyle = '#d9a62e'; ctx.fillRect(g.x0 - wide * (1 - shut) + 5, g.y0 + 2.5, wide - 10, 2)
  }
  ctx.restore()
}

export const flarePlace = (w: World, f: Flare): Vec => 'node' in f.at ? w.creature.spine[f.at.node] : f.at

export const drawFlare = (ctx: Ctx, glow: Ctx, at: Vec, heat: number, time: number, trail: Vec | null) => {
  ctx.fillStyle = '#b5402a'; ctx.beginPath(); ctx.arc(at.x, at.y, 3, 0, TAU); ctx.fill()
  if (heat <= 0.02) return
  const flick = 0.8 + noise(time * 22, at.x) * 0.2
  if (trail) {
    const s = glow.createLinearGradient(trail.x, trail.y, at.x, at.y)
    s.addColorStop(0, 'rgba(255,60,40,0)'); s.addColorStop(1, 'rgba(255,190,150,0.95)')
    glow.strokeStyle = s; glow.lineWidth = 5; glow.lineCap = 'round'
    glow.beginPath(); glow.moveTo(trail.x, trail.y); glow.lineTo(at.x, at.y); glow.stroke()
  }
  const r = (trail ? 40 : 14 + 22 * heat) * flick
  const g = glow.createRadialGradient(at.x, at.y, 0, at.x, at.y, r)
  g.addColorStop(0, `rgba(255,236,214,${heat})`); g.addColorStop(0.18, `rgba(255,96,60,${0.85 * heat})`); g.addColorStop(1, 'rgba(255,30,20,0)')
  glow.fillStyle = g; glow.beginPath(); glow.arc(at.x, at.y, r, 0, TAU); glow.fill()
}

/** Steam, drips, sparks and dust. Pure functions of the ship's clock, so they run backwards when it does. */
export const drawAmbient = (ctx: Ctx, glow: Ctx, w: World) => {
  const T = w.clock
  const steam = (x: number, y: number, dx: number, dy: number, strength: number, seed: number) => {
    for (let i = 0; i < 9; i++) {
      const u = mod(T * 0.34 + i / 9, 1)
      ctx.fillStyle = `rgba(225,232,236,${0.16 * strength * Math.sin(u * Math.PI)})`
      ctx.beginPath(); ctx.arc(x + dx * u + noise(u * 3 + i, seed) * 12 * u, y + dy * u, 3 + u * 13, 0, TAU); ctx.fill()
    }
  }
  const drip = (x: number, y: number, floor: number, period: number) => {
    const u = mod(T / period, 1), fall = 0.24
    ctx.fillStyle = 'rgba(170,215,230,0.9)'
    if (u < fall) { const k = u / fall; ctx.beginPath(); ctx.ellipse(x, lerp(y, floor, k * k), 1.3, 2.4, 0, 0, TAU); ctx.fill() }
    else if (u < fall + 0.2) { const k = (u - fall) / 0.2; ctx.strokeStyle = `rgba(190,225,238,${1 - k})`; ctx.lineWidth = 1; ctx.beginPath(); ctx.ellipse(x, floor, 2 + k * 13, 0.6 + k * 1.6, 0, 0, TAU); ctx.stroke() }
  }
  drip(560, 802, L - 1, 1.9); drip(1068, 670, L - 1, 3.1)
  drip(1838, 450, 466, 1.4)
  steam(1160, 606, 40, 34, 0.9, 3)
  if (w.extractor > 0) steam(1670, 462, 4, -92, w.extractor, 5)
  if (w.power > 0) {
    // Mist over the plants.
    for (let i = 0; i < 16; i++) {
      const u = mod(T * 0.05 + hash(i), 1)
      ctx.fillStyle = `rgba(214,240,226,${0.05 * w.power * Math.sin(u * Math.PI)})`
      ctx.beginPath(); ctx.ellipse(2080 + hash(i * 3) * 860 + u * 40, 640 + hash(i * 5) * 150, 60, 17, 0, 0, TAU); ctx.fill()
    }
  }
  // The stove, seen from inside: tongues of flame, three layers deep, and a few sparks.
  if (w.fire > 0) {
    glow.globalCompositeOperation = 'lighter'
    for (let i = 0; i < 33; i++) {
      const layer = i % 3, x = 66 + hash(i * 7) * 268, base = M - 22
      const h = (54 + hash(i * 5) * 96) * (1 - layer * 0.24) * w.fire * (0.72 + 0.28 * noise(T * 3.1 + i * 1.7, 4)), half = (17 - layer * 4) * (0.5 + 0.5 * w.fire)
      const lean = noise(T * 1.9 + i, 5) * 20, tip = { x: x + lean, y: base - h }
      const g = glow.createLinearGradient(0, base, 0, tip.y)
      g.addColorStop(0, `rgba(255,${[120, 160, 214][layer]},${[34, 60, 130][layer]},${0.34 * w.fire})`); g.addColorStop(0.55, `rgba(255,${[74, 106, 150][layer]},20,${0.24 * w.fire})`); g.addColorStop(1, 'rgba(255,40,6,0)')
      glow.fillStyle = g
      glow.beginPath(); glow.moveTo(x - half, base)
      glow.bezierCurveTo(x - half * 1.25, base - h * 0.42, tip.x - half * 0.5, base - h * 0.6, tip.x, tip.y)
      glow.bezierCurveTo(tip.x + half * 0.42, base - h * 0.55, x + half * 1.3, base - h * 0.36, x + half, base)
      glow.fill()
    }
    for (let i = 0; i < 16; i++) {
      const u = mod(T * (0.3 + hash(i) * 0.3) + hash(i * 3), 1)
      glow.fillStyle = `rgba(255,190,90,${(1 - u) * w.fire})`
      glow.beginPath(); glow.arc(76 + hash(i * 11) * 250 + noise(T + i, 6) * 16, lerp(M - 30, 336, u), 1.3, 0, TAU); glow.fill()
    }
    glow.globalCompositeOperation = 'source-over'
  }
}

/** Dust in the light, over whatever the camera can see. */
export const drawDust = (glow: Ctx, w: World, x0: number, y0: number, x1: number, y1: number) => {
  for (let i = 0; i < 54; i++) {
    const wide = x1 - x0, high = y1 - y0
    const x = x0 + mod(hash(i) * wide + w.clock * (3 + hash(i * 3) * 6) - x0 * 0.9, wide), y = y0 + mod(hash(i * 5) * high + Math.sin(w.clock * 0.3 + i) * 12 - y0 * 0.9, high)
    glow.fillStyle = `rgba(255,236,210,${0.05 + 0.13 * hash(i * 7) * (0.35 + 0.65 * w.power)})`
    glow.beginPath(); glow.arc(x, y, 0.5 + hash(i * 9) * high * 0.0016, 0, TAU); glow.fill()
  }
}
