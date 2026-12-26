// The field it came from. The only place in the game with a sky.
import { newCreature } from '../creature.ts'
import { TAU, hash, lerp, noise, smooth } from '../math.ts'
import type { Box } from '../ship.ts'
import type { World } from '../world.ts'
import { drawCreature } from './creature.ts'
import type { Look } from './creature.ts'
import { drawPerson } from './people.ts'
import { drawBloom } from './things.ts'

type Ctx = CanvasRenderingContext2D

export const MEADOW = { x: 6000, y: 600, cradle: { x: 5984, y: 628 }, view: { x: 6086, y: 548, h: 560 } }

// Asleep, curled round the place where her hands are, like a cat round a kitten.
const mother = newCreature(5904, 652, 1.75)
mother.asleep = true
mother.p = { x: 5902, y: 650 }
mother.facing = 0.16
const CURVE = [[5902, 650], [5870, 638], [5843, 612], [5832, 577], [5842, 541], [5868, 512], [5903, 493], [5942, 484], [5981, 484], [6018, 494], [6049, 513], [6071, 540], [6081, 572], [6081, 606]]
CURVE.forEach(([x, y], i) => { mother.spine[i].x = x; mother.spine[i].y = y })
// Outer arms rest on the grass. Inner arms lie open, or fold round what they hold.
const REST = [[5806, 712], [5752, 590], [5822, 446], [5958, 412]]
const OPEN = [[5966, 706], [5916, 580], [5962, 560], [6026, 570]], SHUT = [[5978, 650], [5962, 622], [5982, 606], [6004, 618]]
const pose = (embrace: number, time: number) => {
  const u = smooth(embrace)
  mother.limbs.forEach((l, i) => {
    const k = i % 4, inner = l.side < 0
    const a = inner ? OPEN[k] : REST[k], b = inner ? SHUT[k] : REST[k]
    l.step = 1
    l.foot = { x: lerp(a[0], b[0], u), y: lerp(a[1], b[1], u) + noise(time * 0.4, i) * 1.2 }
  })
}

const HORIZON = 404
export const drawMeadow = (ctx: Ctx, glow: Ctx, lit: Ctx, w: World, seen: Box, look: Look) => {
  const wide = seen.x1 - seen.x0
  lit.fillStyle = '#d0cabf'; lit.fillRect(seen.x0, seen.y0, wide, seen.y1 - seen.y0)
  const sky = ctx.createLinearGradient(0, HORIZON - 230, 0, HORIZON)
  sky.addColorStop(0, '#2f6f9f'); sky.addColorStop(0.55, '#5fa3b4'); sky.addColorStop(0.86, '#b9cfae'); sky.addColorStop(1, '#f6cf98')
  ctx.fillStyle = sky; ctx.fillRect(seen.x0, seen.y0, wide, HORIZON - seen.y0 + 2)
  // A ringed neighbour, pale with distance, and a low sun.
  ctx.save(); ctx.translate(6336, 330); ctx.rotate(-0.3)
  ctx.fillStyle = 'rgba(255,240,226,0.62)'; ctx.beginPath(); ctx.arc(0, 0, 42, 0, TAU); ctx.fill()
  ctx.strokeStyle = 'rgba(255,240,226,0.75)'; ctx.lineWidth = 5; ctx.beginPath(); ctx.ellipse(0, 0, 82, 14, 0, -0.35, Math.PI + 0.35); ctx.stroke(); ctx.restore()
  const sun = glow.createRadialGradient(5760, 372, 0, 5760, 372, 210)
  sun.addColorStop(0, 'rgba(255,238,200,0.7)'); sun.addColorStop(0.1, 'rgba(255,224,170,0.34)'); sun.addColorStop(1, 'rgba(255,214,160,0)')
  glow.fillStyle = sun; glow.beginPath(); glow.arc(5760, 372, 210, 0, TAU); glow.fill()
  for (const [y, h, c] of [[HORIZON - 4, 46, '#8fb39a'], [HORIZON + 6, 26, '#7fae86']] as const) {
    ctx.fillStyle = c; ctx.beginPath(); ctx.moveTo(seen.x0, HORIZON + 30)
    for (let x = seen.x0; x <= seen.x1 + 40; x += 40) ctx.lineTo(x, y - h * (0.5 + 0.5 * noise(x / 210, h)))
    ctx.lineTo(seen.x1 + 40, HORIZON + 30); ctx.fill()
  }
  const field = ctx.createLinearGradient(0, HORIZON, 0, 820)
  field.addColorStop(0, '#8fbd84'); field.addColorStop(0.4, '#6da56c'); field.addColorStop(1, '#4a8556')
  ctx.fillStyle = field; ctx.fillRect(seen.x0, HORIZON, wide, seen.y1 - HORIZON + 10)

  const carried = Math.hypot(w.pearlAt.x - MEADOW.cradle.x, w.pearlAt.y - MEADOW.cradle.y) > 1
  const people = w.people.filter(p => p.shown).map(p => ({ p, s: p.track.at(p.t) }))
  // Flowers get bigger as they get closer; whoever stands among them is drawn in turn.
  const rows = 15
  for (let row = 0; row < rows; row++) {
    const near = row / (rows - 1), y = lerp(HORIZON + 8, 790, near ** 1.35), h = lerp(5, 46, near ** 1.2)
    const next = lerp(HORIZON + 8, 790, ((row + 1) / (rows - 1)) ** 1.35)
    const gap = lerp(15, 46, near)
    for (let i = Math.floor(seen.x0 / gap) - 1; i < seen.x1 / gap + 1; i++) {
      const seed = i * 37 + row * 991, x = i * gap + (hash(seed) - 0.5) * gap * 1.5
      // They leave a clearing round her, and a path where people walk.
      const dx = (x - 5958) / 182, dy = (y - 586) / 150
      if (dx * dx + dy * dy < 1 || (x > 6010 && y > 646 && y < 712)) continue
      drawBloom(ctx, x, y + hash(seed + 5) * (next - y), h * (0.75 + hash(seed + 7) * 0.6), seed, 0, w.time + x * 0.012)
    }
    if (y <= 640 && next > 640) { pose(w.embrace, w.time); drawCreature(ctx, glow, mother, w.time * 0.4, look); if (w.pearl >= 0 && !carried) pearl(ctx, glow, w) }
    for (const { p, s } of people) if (s.y > y && s.y <= next) drawPerson(ctx, p.name, s, w.time)
  }
  if (w.pearl >= 0 && carried) pearl(ctx, glow, w)
}

const pearl = (ctx: Ctx, glow: Ctx, w: World) => {
  const { x, y } = w.pearlAt
  const g = ctx.createRadialGradient(x - 4, y - 5, 1, x, y, 13)
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, '#f7e6dc'); g.addColorStop(0.8, '#d9c3dc'); g.addColorStop(1, '#a9b9d6')
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, 11, 0, TAU); ctx.fill()
  ctx.strokeStyle = 'rgba(120,90,120,0.45)'; ctx.lineWidth = 0.8; ctx.stroke()
  glow.fillStyle = `rgba(255,240,220,${0.2 + 0.4 * w.creature.hum})`; glow.beginPath(); glow.arc(x, y, 9, 0, TAU); glow.fill()
}
