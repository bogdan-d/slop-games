// The body: a head that goes where it is told, a spine that trails after it, and eight arms that find their own holds.
import { TAU, clamp, damp, dist, lerp, noise, smooth, turn } from './math.ts'
import type { Vec } from './math.ts'
import { castSolid, nearestSurface, pushOut } from './ship.ts'

export const NODES = 14
const SEGMENT = 20
/** Body thickness along the spine, at size 1. */
export const GIRTH = [13, 12, 17, 22, 23, 21, 19, 17, 15, 12.5, 10, 7.5, 5, 2.5]
export const UPPER = 50, FORE = 58
const REACH = UPPER + FORE

type Limb = { node: number; side: 1 | -1; angle: number; rest: number; foot: Vec; from: Vec; to: Vec; step: number }

export type Creature = {
  p: Vec
  v: Vec
  /** 1 is enormous, 0.15 sits in a palm. */
  size: number
  facing: number
  spine: Vec[]
  limbs: Limb[]
  /** 1 singed and smoking, 0 not. Follows the fire exactly. */
  burn: number
  /** 1 soaked in old blood, 0 ivory. Each mended person takes some of it back. */
  stain: number
  /** Drops held in the hands. */
  carried: number
  /** 0..1 while humming. */
  hum: number
  /** Where the front hands are holding someone, if they are. */
  grip: Vec | null
  /** 1 curled up into a pearl. */
  curl: number
  /** 1 crouched with the crest folded flat. */
  low: number
  asleep: boolean
}

export const newCreature = (x: number, y: number, size: number): Creature => {
  const spine = Array.from({ length: NODES }, (_, i) => ({ x: x - i * SEGMENT * size, y }))
  const limb = (node: number, side: 1 | -1, angle: number, rest: number): Limb => {
    const foot = { x: spine[node].x + Math.cos(angle) * rest * size, y: y + side * Math.sin(angle) * rest * size }
    return { node, side, angle, rest, foot, from: { ...foot }, to: { ...foot }, step: 1 }
  }
  const sides = [1, -1] as const
  return {
    p: { x, y }, v: { x: 0, y: 0 }, size, facing: 0, spine,
    limbs: sides.flatMap(s => [limb(2, s, 0.62, 84), limb(4, s, 1.2, 76), limb(6, s, 1.75, 74), limb(8, s, 2.3, 70)]),
    burn: 0, stain: 0, carried: 0, hum: 0, grip: null, curl: 0, low: 0, asleep: false,
  }
}

export const coreRadius = (c: Creature) => 30 * c.size
const topSpeed = (c: Creature) => 345 * c.size ** 0.55

/** Puts the creature somewhere else, body and all, trailing off in direction `angle`. */
export const place = (c: Creature, x: number, y: number, angle: number) => {
  c.p = { x, y }
  c.v = { x: 0, y: 0 }
  c.facing = angle
  c.spine.forEach((n, i) => {
    n.x = x - Math.cos(angle) * i * SEGMENT * c.size
    n.y = y - Math.sin(angle) * i * SEGMENT * c.size
    if (i) pushOut(n, GIRTH[i] * c.size * 0.5)
  })
  for (const l of c.limbs) { l.foot = footTarget(c, l); l.step = 1 }
}

const forward = (c: Creature, i: number): Vec => {
  const a = c.spine[Math.max(i - 1, 0)], b = c.spine[Math.max(i, 1)]
  const d = dist(a.x, a.y, b.x, b.y) || 1
  return { x: (a.x - b.x) / d, y: (a.y - b.y) / d }
}

/** Where an arm would like to hold on: a wall if one is in the way or close by, otherwise the wall behind. */
const footTarget = (c: Creature, l: Limb): Vec => {
  const root = c.spine[l.node], f = forward(c, l.node)
  const a = Math.atan2(f.y, f.x) + l.side * l.angle
  const dx = Math.cos(a), dy = Math.sin(a), reach = l.rest * c.size
  const hit = castSolid(root.x, root.y, dx, dy, reach)
  const x = root.x + dx * hit, y = root.y + dy * hit
  if (hit < reach) return { x, y }
  return nearestSurface(x, y, 34 * c.size) ?? { x, y }
}

/** Moves the creature for one frame. `want` is a direction no longer than 1. */
export const moveCreature = (c: Creature, want: Vec, dt: number, onTap?: (x: number, y: number) => void) => {
  const speed = topSpeed(c)
  c.v.x = damp(c.v.x, want.x * speed, 7, dt)
  c.v.y = damp(c.v.y, want.y * speed, 7, dt)
  const before = { ...c.p }
  c.p.x += c.v.x * dt
  c.p.y += c.v.y * dt
  if (pushOut(c.p, coreRadius(c)) && dt > 0) {
    // Lose only the speed that went into the wall.
    c.v.x = (c.p.x - before.x) / dt
    c.v.y = (c.p.y - before.y) / dt
  }
  const pace = Math.hypot(c.v.x, c.v.y)
  if (pace > speed * 0.08) c.facing += turn(c.facing, Math.atan2(c.v.y, c.v.x)) * (1 - Math.exp(-9 * dt))
  settle(c, dt, onTap)
}

/** Lets spine and arms catch up with the head. */
export const settle = (c: Creature, dt: number, onTap?: (x: number, y: number) => void) => {
  const s = c.size, seg = SEGMENT * s
  c.spine[0].x = c.p.x
  c.spine[0].y = c.p.y
  for (let i = 1; i < NODES; i++) {
    const a = c.spine[i - 1], b = c.spine[i]
    let angle = Math.atan2(b.y - a.y, b.x - a.x)
    // No sharp kinks: each segment may only bend so far from the one before it.
    const prev = i === 1 ? c.facing + Math.PI : Math.atan2(a.y - c.spine[i - 2].y, a.x - c.spine[i - 2].x)
    const limit = i === 1 ? 0.9 : 0.55
    angle = prev + clamp(turn(prev, angle), -limit, limit)
    b.x = a.x + Math.cos(angle) * seg
    b.y = a.y + Math.sin(angle) * seg
    pushOut(b, Math.min(GIRTH[i], 16) * s * 0.7)
  }

  const speed = Math.hypot(c.v.x, c.v.y)
  const hurry = clamp(speed / topSpeed(c))
  const duration = lerp(0.24, 0.11, hurry)
  c.limbs.forEach((l, i) => {
    const root = c.spine[l.node]
    if (c.grip && l.node === 2) {
      const gx = c.grip.x + l.side * 7 - root.x, gy = c.grip.y + l.side * 3 - root.y
      // Arms are arms: they never stretch.
      const k = Math.min(1, (REACH * s * 0.96) / (Math.hypot(gx, gy) || 1))
      l.foot.x = damp(l.foot.x, root.x + gx * k, 12, dt)
      l.foot.y = damp(l.foot.y, root.y + gy * k, 12, dt)
      l.step = 1
      return
    }
    if (l.step < 1) {
      l.step = Math.min(1, l.step + dt / duration)
      const u = smooth(l.step), lift = Math.sin(l.step * Math.PI) * 9 * s
      const f = forward(c, l.node)
      l.foot.x = lerp(l.from.x, l.to.x, u) - f.y * -l.side * lift * 0.4
      l.foot.y = lerp(l.from.y, l.to.y, u) + f.x * -l.side * lift * 0.4
      if (l.step === 1) onTap?.(l.foot.x, l.foot.y)
      return
    }
    const target = footTarget(c, l)
    const lead = 0.07
    const off = dist(l.foot.x, l.foot.y, target.x + c.v.x * lead, target.y + c.v.y * lead)
    const stretched = dist(root.x, root.y, l.foot.x, l.foot.y) > REACH * s * 0.97
    // Take turns: an arm lets go only while its neighbours are holding.
    const neighbours = [c.limbs[(i + 4) % 8], ...(i % 4 > 0 ? [c.limbs[i - 1]] : []), ...(i % 4 < 3 ? [c.limbs[i + 1]] : [])]
    if (stretched || (off > lerp(18, 44, hurry) * s && neighbours.every(n => n.step >= 1))) {
      l.from = { ...l.foot }
      const ahead = { x: target.x + c.v.x * lead * 1.6, y: target.y + c.v.y * lead * 1.6 }
      const d = dist(root.x, root.y, ahead.x, ahead.y) || 1
      const free = castSolid(root.x, root.y, (ahead.x - root.x) / d, (ahead.y - root.y) / d, d)
      l.to = { x: root.x + ((ahead.x - root.x) / d) * free, y: root.y + ((ahead.y - root.y) / d) * free }
      l.step = 0
    }
  })
}

/** Two-bone elbow position for an arm from `a` to `b`. */
export const elbow = (a: Vec, b: Vec, upper: number, fore: number, side: number): Vec => {
  const d = clamp(dist(a.x, a.y, b.x, b.y), 1, (upper + fore) * 0.999)
  const base = Math.atan2(b.y - a.y, b.x - a.x)
  const bend = Math.acos(clamp((upper * upper + d * d - fore * fore) / (2 * upper * d), -1, 1))
  return { x: a.x + Math.cos(base + side * bend) * upper, y: a.y + Math.sin(base + side * bend) * upper }
}

/** The front hand closest to a point: where loose drops fly to. */
export const nearestHand = (c: Creature, x: number, y: number): Vec => {
  const [a, b] = c.limbs.filter(l => l.node === 2)
  return dist(a.foot.x, a.foot.y, x, y) < dist(b.foot.x, b.foot.y, x, y) ? a.foot : b.foot
}

/** Spine as drawn: breathing, swaying, and wound into a spiral when curled. */
export const bodyLine = (c: Creature, time: number): Vec[] => {
  const s = c.size
  const cx = c.p.x, cy = c.p.y
  return c.spine.map((n, i) => {
    const f = forward(c, i)
    const sway = noise(time * 0.7 + i * 0.35, 7) * 2.2 * s * (i / NODES)
    const x = n.x - f.y * sway, y = n.y + f.x * sway
    if (c.curl <= 0) return { x, y }
    const a = c.facing + (i / NODES) * TAU * 1.35
    const r = lerp(8, 42, (i / (NODES - 1)) ** 0.7) * s
    const u = smooth(c.curl)
    return { x: lerp(x, cx + Math.cos(a) * r, u), y: lerp(y, cy + Math.sin(a) * r, u) }
  })
}
