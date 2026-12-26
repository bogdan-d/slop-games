// The creature, drawn from its rig. `self` is how it sees itself; `seen` is the same shape as people saw it.
import { FORE, GIRTH, NODES, UPPER, bodyLine, elbow } from '../creature.ts'
import type { Creature } from '../creature.ts'
import { TAU, clamp, css, hash, hex, lerp, mix, noise, smooth } from '../math.ts'
import type { Rgb, Vec } from '../math.ts'

export type Look = 'self' | 'seen'
type Ctx = CanvasRenderingContext2D

const IVORY = hex('#f4e9d8'), SHADE = hex('#c9ae9c'), LINE = hex('#7a5450'), PEACH = hex('#f2a184')
// Soaked in old blood, and singed.
const RUST = hex('#7d3833'), RUST_SHADE = hex('#4e2023'), RUST_LINE = hex('#2c1216'), RUST_TIP = hex('#95483d')
const ASH = hex('#8b8079'), ASH_LINE = hex('#3b3230')
const VOID = hex('#040405'), VOID_EDGE = hex('#2b3135')
const RED = hex('#b80f1c')

/** Closed curve through the midpoints of `pts`. */
const softPath = (ctx: Ctx, pts: Vec[]) => {
  const n = pts.length
  ctx.beginPath()
  ctx.moveTo((pts[n - 1].x + pts[0].x) / 2, (pts[n - 1].y + pts[0].y) / 2)
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n]
    ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2)
  }
  ctx.closePath()
}

/** A ribbon along a line of points with its own width at each one. */
const ribbon = (ctx: Ctx, pts: Vec[], width: (t: number) => number) => {
  const left: Vec[] = [], right: Vec[] = []
  pts.forEach((p, i) => {
    const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, pts.length - 1)]
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1, w = width(i / (pts.length - 1)) / 2
    const nx = (-(b.y - a.y) / d) * w, ny = ((b.x - a.x) / d) * w
    left.push({ x: p.x + nx, y: p.y + ny })
    right.push({ x: p.x - nx, y: p.y - ny })
  })
  softPath(ctx, [...left, ...right.reverse()])
}

/** A petal from `root` pointing along `angle`. */
const petal = (ctx: Ctx, root: Vec, angle: number, length: number, width: number) => {
  const cx = Math.cos(angle), cy = Math.sin(angle)
  const mx = root.x + cx * length * 0.5, my = root.y + cy * length * 0.5
  ctx.beginPath()
  ctx.moveTo(root.x, root.y)
  ctx.quadraticCurveTo(mx - cy * width, my + cx * width, root.x + cx * length, root.y + cy * length)
  ctx.quadraticCurveTo(mx + cy * width, my - cx * width, root.x, root.y)
}

/** `part` splits it so that someone it is holding can be drawn between its body and its front hands. */
export const drawCreature = (ctx: Ctx, glow: Ctx, c: Creature, time: number, look: Look, part: 'all' | 'body' | 'hands' = 'all') => {
  const s = c.size, seen = look === 'seen'
  const burn = seen ? 0 : c.burn
  const tone = (fair: Rgb, bloody: Rgb, singed: Rgb, dark: Rgb) => (seen ? dark : mix(mix(fair, bloody, c.stain), singed, burn * 0.8))
  const skin = tone(IVORY, RUST, ASH, VOID), shade = tone(SHADE, RUST_SHADE, ASH_LINE, VOID), line = tone(LINE, RUST_LINE, ASH_LINE, VOID_EDGE), tip = tone(PEACH, RUST_TIP, ASH, VOID)
  const curl = smooth(c.curl)
  const body = bodyLine(c, time)
  const tangent = (i: number): Vec => {
    const a = body[Math.max(i - 1, 0)], b = body[Math.min(i + 1, NODES - 1)]
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1
    return { x: (a.x - b.x) / d, y: (a.y - b.y) / d }
  }
  const breath = 1 + Math.sin(time * 1.9) * 0.025
  const girth = (i: number) => GIRTH[i] * s * breath * lerp(1, 0.8, curl)
  const edge = (i: number, side: number): Vec => {
    const f = tangent(i), r = girth(i)
    return { x: body[i].x - f.y * side * r, y: body[i].y + f.x * side * r }
  }

  ctx.save()
  glow.save()
  ctx.lineCap = ctx.lineJoin = glow.lineCap = glow.lineJoin = 'round'
  const thin = (seen ? 1.2 : 1.7) * s

  // Streamers: a silk moth's tails, or a devil's.
  const end = body[NODES - 1], away = tangent(NODES - 1)
  if (curl < 0.9 && part !== 'hands') {
    const base = Math.atan2(-away.y, -away.x), long = 74 * s * (1 - curl)
    for (const side of [1, -1]) {
      const pts: Vec[] = []
      let x = body[NODES - 2].x, y = body[NODES - 2].y, a = base + side * 0.25
      for (let k = 0; k < 9; k++) {
        pts.push({ x, y })
        a += side * 0.05 + Math.sin(time * 1.7 - k * 0.75 + side) * 0.09
        x += Math.cos(a) * long / 9
        y += Math.sin(a) * long / 9
      }
      ribbon(ctx, pts, t => lerp(4, 10.5, smooth(t * 1.5)) * s * (1 - smooth((t - 0.72) / 0.28)) + 0.6 * s)
      ctx.fillStyle = css(mix(shade, tip, 0.5)); ctx.strokeStyle = css(line, 0.7); ctx.lineWidth = thin * 0.7
      ctx.fill(); ctx.stroke()
    }
  }

  // Arms, tucked away as it curls up.
  const reach = 1 - curl
  if (reach > 0.02) {
    for (const l of c.limbs) {
      if (part !== 'all' && (l.node === 2) !== (part === 'hands')) continue
      const root = edge(l.node, l.side * 0.5)
      const foot = { x: lerp(root.x, l.foot.x, reach), y: lerp(root.y, l.foot.y, reach) }
      const bend = elbow(root, foot, UPPER * s, FORE * s, l.node <= 4 ? l.side : -l.side)
      const wet = l.node === 2 ? clamp(c.carried / 12) : 0
      const pts: Vec[] = []
      for (let k = 0; k <= 10; k++) {
        // A cubic pulled hard towards the elbow: bends like an arm, flows like seaweed.
        const t = k / 10, u = 1 - t
        const p1x = lerp(root.x, bend.x, 0.82), p1y = lerp(root.y, bend.y, 0.82), p2x = lerp(foot.x, bend.x, 0.78), p2y = lerp(foot.y, bend.y, 0.78)
        pts.push({
          x: u * u * u * root.x + 3 * u * u * t * p1x + 3 * u * t * t * p2x + t * t * t * foot.x,
          y: u * u * u * root.y + 3 * u * u * t * p1y + 3 * u * t * t * p2y + t * t * t * foot.y,
        })
      }
      const wide = (t: number) => (lerp(13, 4.6, t ** 0.7) + Math.exp(-(((t - 0.62) / 0.16) ** 2)) * 1.8) * s
      ribbon(ctx, pts, wide)
      if (wet > 0) {
        const g = ctx.createLinearGradient(bend.x, bend.y, foot.x, foot.y)
        g.addColorStop(0, css(skin)); g.addColorStop(1, css(mix(skin, RED, wet)))
        ctx.fillStyle = g
      } else ctx.fillStyle = css(l.side < 0 ? mix(skin, shade, 0.22) : skin)
      ctx.strokeStyle = css(line); ctx.lineWidth = thin
      ctx.stroke(); ctx.fill()

      // Hands: four long fingers and a careful grip.
      const hand = mix(mix(skin, tip, 0.45), RED, wet)
      const out = Math.atan2(foot.y - pts[8].y, foot.x - pts[8].x)
      const lifted = l.step < 1 ? Math.sin(l.step * Math.PI) : 0
      const holding = c.grip && l.node === 2 ? 1 : 0
      const spread = lerp(lerp(0.44, 0.15, lifted), 0.3, holding)
      for (const [width, colour] of [[4.9, line], [3.2, hand]] as const) {
        ctx.strokeStyle = css(colour)
        for (let k = 0; k < 4; k++) {
          const a = out + (k - 1.5) * spread, long = (k === 0 || k === 3 ? 15 : 20) * s
          const kx = foot.x + Math.cos(a) * long * 0.5, ky = foot.y + Math.sin(a) * long * 0.5
          const b = a + (k - 1.5) * 0.2 + holding * (k < 2 ? 0.8 : -0.8)
          ctx.lineWidth = width * s
          ctx.beginPath(); ctx.moveTo(foot.x, foot.y)
          ctx.quadraticCurveTo(kx, ky, kx + Math.cos(b) * long * 0.55, ky + Math.sin(b) * long * 0.55)
          ctx.stroke()
        }
      }
      ctx.fillStyle = css(hand)
      ctx.beginPath(); ctx.arc(foot.x, foot.y, 4.6 * s, 0, TAU); ctx.fill()
      if (wet > 0.05) {
        glow.fillStyle = css(RED, wet * (seen ? 0.7 : 0.3))
        glow.beginPath(); glow.arc(foot.x, foot.y, 7 * s, 0, TAU); glow.fill()
      }
    }
  }

  if (part === 'hands') { ctx.restore(); glow.restore(); return }

  // Frills down the back ripple from head to tail.
  for (let i = 4; i < NODES - 1; i++) {
    const f = tangent(i), back = Math.atan2(-f.y, -f.x)
    for (const side of [1, -1]) {
      const wave = Math.sin(time * 2.2 - i * 0.7) * 0.24
      petal(ctx, edge(i, side * 0.75), back - side * (0.8 + wave), girth(i) * lerp(1.7, 0.9, curl), girth(i) * 0.5)
      ctx.fillStyle = css(mix(shade, tip, 0.6)); ctx.strokeStyle = css(line, 0.6); ctx.lineWidth = thin * 0.6
      ctx.fill(); ctx.stroke()
    }
  }

  const outline: Vec[] = []
  for (let i = 0; i < NODES; i++) outline.push(edge(i, 1))
  outline.push({ x: end.x - away.x * 6 * s, y: end.y - away.y * 6 * s })
  for (let i = NODES - 1; i >= 0; i--) outline.push(edge(i, -1))
  softPath(ctx, outline)
  ctx.fillStyle = css(skin); ctx.strokeStyle = css(line); ctx.lineWidth = thin * 1.2
  ctx.stroke(); ctx.fill()

  const heart = body[3]
  if (!seen) {
    ctx.save()
    ctx.clip()
    // Round the body with shade along the lower edge.
    ctx.translate(0, -9 * s)
    softPath(ctx, outline)
    ctx.translate(0, 9 * s)
    ctx.rect(heart.x - 600 * s, heart.y - 600 * s, 1200 * s, 1200 * s)
    ctx.fillStyle = css(shade, 0.75)
    ctx.fill('evenodd')
    ctx.strokeStyle = css(mix(shade, line, 0.35), 0.5)
    ctx.lineWidth = 1.4 * s
    for (let i = 4; i < NODES - 1; i++) {
      const a = edge(i, 1), b = edge(i, -1), f = tangent(i), r = girth(i) * 0.7
      ctx.beginPath(); ctx.moveTo(a.x, a.y)
      ctx.quadraticCurveTo(body[i].x - f.x * r, body[i].y - f.y * r, b.x, b.y)
      ctx.stroke()
    }
    ctx.restore()
  }

  // The pearl it came from and will become: a steady disc, never a heartbeat.
  const disc = 8.5 * s
  if (!seen) {
    ctx.fillStyle = css(line, 0.8); ctx.beginPath(); ctx.arc(heart.x, heart.y, disc + 1.4 * s, 0, TAU); ctx.fill()
    ctx.fillStyle = '#fff6e6'; ctx.beginPath(); ctx.arc(heart.x, heart.y, disc, 0, TAU); ctx.fill()
    glow.fillStyle = 'rgba(255,238,212,0.6)'; glow.beginPath(); glow.arc(heart.x, heart.y, disc, 0, TAU); glow.fill()
    const halo = glow.createRadialGradient(heart.x, heart.y, disc, heart.x, heart.y, disc * 3)
    halo.addColorStop(0, 'rgba(255,224,180,0.2)'); halo.addColorStop(1, 'rgba(255,224,180,0)')
    glow.fillStyle = halo; glow.beginPath(); glow.arc(heart.x, heart.y, disc * 3, 0, TAU); glow.fill()
  }

  if (burn > 0.02) {
    // Embers in the down.
    for (let i = 1; i < NODES - 1; i++) {
      for (let k = 0; k < 2; k++) {
        const seed = i * 7 + k * 53
        const p = edge(i, (hash(seed) - 0.5) * 1.5), q = edge(i + 1, (hash(seed + 7) - 0.5) * 1.5), m = edge(i, (hash(seed + 3) - 0.5) * 1.9)
        const heat = burn * clamp(0.5 + noise(time * 2.1 + i * 1.3, k) * 0.7)
        glow.strokeStyle = `rgba(255,${80 + 80 * heat | 0},24,${heat * (k ? 0.45 : 0.85)})`
        glow.lineWidth = (0.6 + heat * 1.3) * s
        glow.beginPath(); glow.moveTo(p.x, p.y); glow.lineTo((m.x + q.x) / 2, (m.y + q.y) / 2); glow.lineTo(q.x, q.y); glow.stroke()
      }
    }
  }

  // A ruff of down where the head meets the body.
  const neck = tangent(1), nape = Math.atan2(-neck.y, -neck.x)
  for (let layer = 0; layer < 2; layer++) {
    const at = { x: body[1].x - neck.x * (layer ? -4 : 5) * s, y: body[1].y - neck.y * (layer ? -4 : 5) * s }
    for (let k = 0; k < 13; k++) {
      const a = nape + (k - 6) * 0.29 + noise(time * 0.9 + k, layer) * 0.08
      petal(ctx, at, a, (layer ? 23 : 29) * s, 6 * s)
      ctx.fillStyle = css(layer ? mix(skin, shade, k % 2 ? 0.12 : 0) : mix(shade, tip, 0.35))
      ctx.strokeStyle = css(line, 0.35); ctx.lineWidth = thin * 0.6
      ctx.fill(); ctx.stroke()
    }
  }

  drawHead(ctx, glow, c, body[0], time, { skin, shade, line, tip, seen, curl })
  ctx.restore()
  glow.restore()
}

type HeadStyle = { skin: Rgb; shade: Rgb; line: Rgb; tip: Rgb; seen: boolean; curl: number }

const drawHead = (ctx: Ctx, glow: Ctx, c: Creature, at: Vec, time: number, st: HeadStyle) => {
  const s = c.size * 1.22 * lerp(1, 0.75, st.curl)
  for (const g of [ctx, glow]) {
    g.save()
    g.translate(at.x, at.y)
    g.rotate(c.facing)
    g.scale(s, s)
  }
  // The crest is one wide sheet of folded linen. Lit, it is a nurse's cap. Black, it is horns.
  const speed = clamp(Math.hypot(c.v.x, c.v.y) / 300)
  const lift = (1 - 0.35 * speed + c.hum * 0.12 + noise(time * 0.8, 3) * 0.05) * (1 - st.curl) * (1 - c.low)
  const tx = lerp(-46, 25, lift), ty = lerp(30, 57, lift)
  const sheet = (inset: number) => {
    // Out along the back edge to one tip, home along the front edge, and the same again mirrored.
    ctx.beginPath()
    ctx.moveTo(-25 + inset, 0)
    for (const side of [1, -1]) {
      const back = [[lerp(-38, -30, lift), 17], [lerp(-50, -20, lift), lerp(28, 50, lift)], [tx - inset * 0.5, ty - inset]] as const
      const front = [[lerp(-34, 2, lift), lerp(30, 42, lift)], [-2, 26], [3, 8]] as const
      const [p, q, r] = side === 1 ? back : ([front[1], front[0], back[2]] as const)
      const [u, v, w] = side === 1 ? front : ([back[1], back[0], [-25 + inset, 0]] as const)
      ctx.bezierCurveTo(p[0], side * p[1], q[0], side * q[1], r[0], side * r[1])
      if (side === 1) { ctx.bezierCurveTo(u[0], u[1], v[0], v[1], w[0], w[1]); ctx.lineTo(3, -8) } else ctx.bezierCurveTo(u[0], -u[1], v[0], -v[1], w[0], w[1])
    }
    ctx.closePath()
  }
  sheet(0)
  const linen = ctx.createLinearGradient(-26, 0, 26, 0)
  linen.addColorStop(0, css(mix(st.skin, st.shade, 0.45))); linen.addColorStop(0.45, css(st.skin)); linen.addColorStop(1, css(mix(st.skin, st.tip, 0.65)))
  ctx.fillStyle = linen; ctx.strokeStyle = css(st.line); ctx.lineWidth = st.seen ? 1 : 1.5
  ctx.stroke(); ctx.fill()
  if (!st.seen) {
    // Creases.
    ctx.strokeStyle = css(st.line, 0.4); ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(-25, 0); ctx.lineTo(0, 0); ctx.stroke()
    ctx.strokeStyle = css(st.line, 0.24)
    for (const side of [1, -1]) for (const k of [0.45, 0.8]) { ctx.beginPath(); ctx.moveTo(-23, side * 3); ctx.quadraticCurveTo(lerp(-26, -14, lift), side * lerp(22, 34, k), lerp(-10, tx, k), side * lerp(14, ty, k)); ctx.stroke() }
  }
  ctx.beginPath()
  ctx.moveTo(-17, 0)
  ctx.bezierCurveTo(-17, -18, -5, -24, 7, -22)
  ctx.bezierCurveTo(20, -19, 25, -10, 25, 0)
  ctx.bezierCurveTo(25, 10, 20, 19, 7, 22)
  ctx.bezierCurveTo(-5, 24, -17, 18, -17, 0)
  ctx.strokeStyle = css(st.line); ctx.lineWidth = st.seen ? 1.2 : 1.7
  ctx.stroke()
  const face = ctx.createRadialGradient(9, 0, 2, 2, 0, 27)
  face.addColorStop(0, css(st.skin)); face.addColorStop(0.7, css(st.skin)); face.addColorStop(1, css(mix(st.skin, st.shade, 0.7)))
  ctx.fillStyle = face
  ctx.fill()

  // Small eyes, far out on the sides of the head, with proper lids.
  const beat = (time / 4.3) % 1
  const lid = st.curl > 0.5 || c.asleep ? 1 : beat > 0.955 ? Math.sin((beat - 0.955) / 0.045 * Math.PI) : 0
  for (const side of [1, -1]) {
    if (st.seen) {
      glow.fillStyle = 'rgba(255,176,60,0.95)'
      glow.beginPath(); glow.ellipse(9, side * 17.6, 3, 2.2 * (1 - lid) + 0.2, 0, 0, TAU); glow.fill()
      continue
    }
    ctx.fillStyle = css(PEACH, 0.4 * (1 - c.stain) * (1 - c.burn))
    ctx.beginPath(); ctx.ellipse(-1, side * 13, 5, 3.6, 0, 0, TAU); ctx.fill()
    ctx.fillStyle = css(st.line, 0.55)
    ctx.beginPath(); ctx.ellipse(8.6, side * 17.2, 6, 5.4, 0, 0, TAU); ctx.fill()
    ctx.fillStyle = '#21121c'
    ctx.beginPath(); ctx.ellipse(8.8, side * 17.6, 4.9, 4.4, 0, 0, TAU); ctx.fill()
    if (lid > 0.02) { ctx.fillStyle = css(mix(st.skin, st.shade, 0.3)); ctx.beginPath(); ctx.ellipse(8.6, side * lerp(9, 17.2, lid), 6.4, 5.8, 0, 0, TAU); ctx.fill() }
    if (lid > 0.9) { ctx.strokeStyle = css(st.line, 0.9); ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(8.6, side * 16, 5.2, side * 0.35, side * (Math.PI - 0.35), side < 0); ctx.stroke() }
    if (lid < 0.5) {
      ctx.fillStyle = '#fff8ec'; ctx.beginPath(); ctx.arc(10.6, side * 18.8, 1.5, 0, TAU); ctx.fill()
      glow.fillStyle = 'rgba(255,248,236,0.6)'; glow.beginPath(); glow.arc(10.6, side * 18.8, 1.4, 0, TAU); glow.fill()
    }
  }
  // Freckles down the brow.
  if (!st.seen) for (const [x, y] of [[17, 0], [13, 4], [13, -4], [8, 0]]) { ctx.fillStyle = css(st.shade, 0.7); ctx.beginPath(); ctx.arc(x, y, 1.2, 0, TAU); ctx.fill() }
  ctx.restore()
  glow.restore()
}
