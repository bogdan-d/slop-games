// Puts the picture together: rooms, things, people, creature, walls; then the light; then the lens.
import { joints, stanceOf } from '../crew.ts'
import type { Stance } from '../crew.ts'
import { TAU, clamp, css, hash, lerp, mix, noise, smooth } from '../math.ts'
import type { Rgb } from '../math.ts'
import { ducts, gaps, lightFan, roomIds, rooms, walls } from '../ship.ts'
import type { Box, RoomId } from '../ship.ts'
import { coneOf, stanceAhead } from '../sight.ts'
import type { Cone } from '../sight.ts'
import type { Thing, World } from '../world.ts'
import { drawCreature } from './creature.ts'
import type { Look } from './creature.ts'
import { drawMeadow } from './meadow.ts'
import { drawPerson, drawPool } from './people.ts'
import { createPost } from './post.ts'
import type { Mood } from './post.ts'
import { paintCrates, paintFront, paintLeaves, paintMachines, paintParty, paintRoom } from './rooms.ts'
import { drawAmbient, drawDrop, drawDust, drawFlare, drawGaps, drawThing, flarePlace } from './things.ts'

type Ctx = CanvasRenderingContext2D
/** `h` is how many ship units are visible from top to bottom. */
export type Camera = { x: number; y: number; h: number }
export type View = { camera: Camera; look: Look; mood: Mood; /** -1 in play, 1 when time runs our way. */ dir: number; stamp: { left: string; right: string } | null; hint: number }

type Lamp = { room: RoomId; x: number; y: number; r: number; tint: Rgb; level: number; kind: 'main' | 'battery' | 'always' }
const WARM: Rgb = [255, 206, 146], SOFT: Rgb = [255, 226, 186], COOL: Rgb = [206, 230, 255], RED: Rgb = [255, 72, 48], PINK: Rgb = [255, 164, 226], CYAN: Rgb = [120, 220, 230], AMBER: Rgb = [255, 170, 84]
const lamp = (room: RoomId, x: number, y: number, r: number, tint: Rgb, level: number, kind: Lamp['kind'] = 'main'): Lamp => ({ room, x, y, r, tint, level, kind })
const lamps: Lamp[] = [
  lamp('booth', 540, 330, 260, WARM, 0.75), lamp('booth', 410, 452, 130, AMBER, 0.8, 'battery'), lamp('booth', 624, 330, 210, RED, 0.62, 'battery'),
  lamp('aft', 772, 322, 250, COOL, 0.7), lamp('aft', 1010, 322, 240, COOL, 0.66), lamp('aft', 730, 326, 210, RED, 0.6, 'battery'), lamp('aft', 1046, 326, 200, RED, 0.6, 'battery'),
  lamp('medbay', 1220, 318, 270, COOL, 0.52), lamp('medbay', 1450, 372, 260, SOFT, 0.55), lamp('medbay', 1128, 330, 230, RED, 0.5, 'battery'), lamp('medbay', 1536, 330, 230, RED, 0.5, 'battery'),
  lamp('mess', 1670, 384, 180, WARM, 0.5), lamp('mess', 1850, 320, 270, WARM, 0.42), lamp('mess', 2140, 378, 210, WARM, 0.55), lamp('mess', 2300, 378, 210, WARM, 0.55), lamp('mess', 2410, 330, 170, WARM, 0.3), lamp('mess', 1990, 330, 200, WARM, 0.36),
  lamp('fore', 2580, 330, 230, COOL, 0.62), lamp('fore', 2660, 330, 160, RED, 0.35, 'battery'),
  lamp('seeds', 2830, 326, 280, SOFT, 0.46), lamp('seeds', 3088, 396, 150, PINK, 0.7), lamp('seeds', 3190, 326, 180, SOFT, 0.34),
  lamp('bunks', 1130, 88, 200, AMBER, 0.55), lamp('bunks', 1330, 92, 210, AMBER, 0.55), lamp('bunks', 1560, 80, 190, AMBER, 0.42), lamp('bunks', 980, 70, 170, AMBER, 0.35),
  lamp('bridge', 2230, 110, 420, [150, 170, 235], 0.5, 'always'), lamp('bridge', 1905, 205, 150, CYAN, 0.6), lamp('bridge', 2130, 205, 150, CYAN, 0.6), lamp('bridge', 2364, 205, 150, CYAN, 0.6), lamp('bridge', 1768, 114, 130, CYAN, 0.5), lamp('bridge', 1740, 60, 170, SOFT, 0.35),
  lamp('engine', 500, 612, 230, AMBER, 0.72), lamp('engine', 760, 726, 200, AMBER, 0.62), lamp('engine', 1140, 616, 250, AMBER, 0.72), lamp('engine', 930, 612, 210, AMBER, 0.55),
  lamp('cargo', 1390, 604, 250, SOFT, 0.62), lamp('cargo', 1940, 604, 240, SOFT, 0.62), lamp('cargo', 1660, 700, 190, AMBER, 0.4),
  lamp('garden', 2170, 612, 260, PINK, 0.72), lamp('garden', 2390, 612, 250, SOFT, 0.7), lamp('garden', 2690, 612, 260, PINK, 0.72), lamp('garden', 2880, 612, 240, SOFT, 0.7),
]
/** Even light in a room when the power is on. */
const fill: Record<RoomId, Rgb> = {
  stove: [60, 38, 30], booth: [88, 92, 108], aft: [84, 94, 102], medbay: [88, 102, 104], mess: [104, 80, 62], fore: [84, 94, 112], seeds: [104, 106, 88],
  bunks: [78, 60, 86], bridge: [62, 72, 104], engine: [82, 76, 66], cargo: [78, 74, 66], garden: [90, 110, 98],
}
/** When the lights come back they come back in this order, by distance from the engine room. */
const wake = (b: Box) => clamp(Math.hypot((b.x0 + b.x1) / 2 - 430, (b.y0 + b.y1) / 2 - 650) / 3000)
const roomPower = (w: World, id: RoomId) => ramp01((w.power * 1.25 - wake(rooms[id])) / 0.16)
const ramp01 = (v: number) => clamp(v)

const hull = (() => {
  const p = new Path2D()
  const pts: [number, number][] = [[20, 286], [880, 286], [912, 6], [2668, 6], [2708, 286], [3270, 286], [3380, 420], [3270, 554], [2990, 554], [2990, 862], [350, 862], [350, 554], [20, 554]]
  p.moveTo(20, 420)
  pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; p.arcTo(a[0], a[1], b[0], b[1], 26) })
  p.closePath()
  return p
})()
/** Everywhere the creature can crawl between decks, grates included. */
const crawlspace: Box[] = [...ducts, gaps.galleyGrate, gaps.bunksGrate, gaps.gardenGrate, gaps.messGrate, gaps.seedsGrate]
const wallPath = (() => { const p = new Path2D(); for (const b of walls) p.rect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0); return p })()

export const createScene = (canvas: HTMLCanvasElement) => {
  const sheet = () => document.createElement('canvas')
  const paint = sheet(), light = sheet(), glow = sheet()
  const ctx = paint.getContext('2d', { alpha: false })!, lit = light.getContext('2d', { alpha: false })!, shine = glow.getContext('2d')!
  const post = createPost(canvas)

  const painted = new Map<string, HTMLCanvasElement>()
  let paintedScale = 0
  const cached = (key: string, b: Box, scale: number, draw: (c: Ctx) => void) => {
    if (scale !== paintedScale) { painted.clear(); paintedScale = scale }
    let c = painted.get(key)
    if (!c) {
      c = sheet()
      c.width = Math.ceil((b.x1 - b.x0) * scale); c.height = Math.ceil((b.y1 - b.y0) * scale)
      const g = c.getContext('2d')!
      g.scale(scale, scale); g.translate(-b.x0, -b.y0)
      draw(g)
      painted.set(key, c)
    }
    ctx.drawImage(c, b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0)
  }

  const resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    let w = canvas.clientWidth * ratio, h = canvas.clientHeight * ratio
    const over = Math.sqrt((w * h) / 2_600_000)
    if (over > 1) { w /= over; h /= over }
    w = Math.max(64, Math.round(w)); h = Math.max(64, Math.round(h))
    if (paint.width === w && paint.height === h) return
    for (const c of [paint, glow]) { c.width = w; c.height = h }
    light.width = Math.ceil(w / 4); light.height = Math.ceil(h / 4)
  }

  const speech = (s: Stance, dir: number, scale: number) => {
    if (!s.say || s.said <= 0) return
    const shown = [...s.say].slice(0, Math.ceil(s.said * s.say.length))
    const line = (dir < 0 ? shown.reverse() : shown).join('')
    const head = joints(s).head, size = clamp(19 / scale, 7, 30)
    shine.font = `600 ${size}px Jost, sans-serif`
    shine.textAlign = 'center'; shine.textBaseline = 'alphabetic'
    const y = head.y - 17 - size * 0.4
    const wide = shine.measureText(line).width
    ctx.fillStyle = 'rgba(4,5,10,0.72)'
    ctx.beginPath(); ctx.roundRect(head.x - wide / 2 - size * 0.45, y - size, wide + size * 0.9, size * 1.36, size * 0.3); ctx.fill()
    shine.fillStyle = 'rgba(255,246,228,0.96)'
    shine.fillText(line, head.x, y)
  }

  const beam = (g: Ctx, c: Cone, tint: Rgb, near: number, far: number) => {
    const grad = g.createRadialGradient(c.x, c.y, 0, c.x, c.y, c.range)
    grad.addColorStop(0, css(tint, near)); grad.addColorStop(0.65, css(tint, lerp(near, far, 0.6))); grad.addColorStop(1, css(tint, far))
    g.fillStyle = grad
    g.fill(lightFan(c.x, c.y, c.range, c.angle, c.spread, 48))
  }

  return (w: World, view: View) => {
    resize()
    const { camera, look } = view
    const W = paint.width, H = paint.height, scale = H / camera.h
    const halfW = W / scale / 2, halfH = camera.h / 2
    const seen: Box = { x0: camera.x - halfW, y0: camera.y - halfH, x1: camera.x + halfW, y1: camera.y + halfH }
    const visible = (b: Box, pad = 0) => b.x1 > seen.x0 - pad && b.x0 < seen.x1 + pad && b.y1 > seen.y0 - pad && b.y0 < seen.y1 + pad
    const aim = (g: Ctx, k: number) => g.setTransform(scale * k, 0, 0, scale * k, (W / 2 - camera.x * scale) * k, (H / 2 - camera.y * scale) * k)
    for (const [g, c] of [[ctx, paint], [shine, glow], [lit, light]] as const) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, c.width, c.height) }

    if (camera.x > 5000) {
      // Not the ship at all: a field, in daylight.
      aim(ctx, 1); aim(shine, 1); aim(lit, light.width / W)
      drawMeadow(ctx, shine, lit, w, seen, look)
      for (const p of w.people) if (p.shown) speech(p.track.at(p.t), view.dir, scale)
      if (view.stamp) stamp(view.stamp)
      return post(paint, light, glow, view.mood)
    }

    // Space.
    ctx.fillStyle = '#05060c'; ctx.fillRect(0, 0, W, H)
    for (let i = 0; i < 260; i++) {
      const deep = 0.08 + hash(i * 7) * 0.12
      const x = (((hash(i) * W * 1.4 - camera.x * deep * scale) % (W * 1.4)) + W * 1.4) % (W * 1.4), y = (((hash(i * 3) * H * 1.4 - camera.y * deep * scale) % (H * 1.4)) + H * 1.4) % (H * 1.4)
      shine.fillStyle = `rgba(214,224,255,${0.12 + hash(i * 5) ** 3 * 0.6})`
      const r = (0.5 + hash(i * 9) ** 5 * 1.5) * (H / 900)
      shine.fillRect(x, y, r * 1.6, r * 1.6)
    }
    aim(ctx, 1); aim(shine, 1)
    // The hull hides stars drawn into the glow layer.
    shine.globalCompositeOperation = 'destination-out'; shine.fill(hull); shine.globalCompositeOperation = 'source-over'
    ctx.fillStyle = '#161a26'; ctx.fill(hull)
    ctx.strokeStyle = '#4b566e'; ctx.lineWidth = 5; ctx.stroke(hull)
    ctx.fillStyle = '#05060a'
    for (const id of ['cargo'] as const) { const b = rooms[id]; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0) }

    const step = [0.5, 0.8, 1.25, 2, 3, 4.2].find(s => s >= scale * 0.94) ?? 4.2
    for (const b of crawlspace) {
      ctx.fillStyle = '#66727f'; ctx.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0)
      ctx.fillStyle = '#525d69'; for (let x = b.x0 + 14; x < b.x1; x += 26) ctx.fillRect(x, b.y0, 3, b.y1 - b.y0)
    }
    const inView = roomIds.filter(id => visible(rooms[id]))
    for (const id of inView) cached(id, rooms[id], step, c => paintRoom(c, id))

    ctx.save(); shine.save()
    drawAmbient(ctx, shine, w)
    ctx.restore(); shine.restore()
    if (visible(rooms.booth)) drawLever(ctx, w.lever)
    if (w.party > 0 && visible(rooms.mess)) {
      paintParty(ctx)
      // Candle flames, leaning whichever way time is going.
      for (let i = 0; i < 5; i++) { const x = 2208 + i * 7.4, h = 5 + noise(w.clock * 5, i) * 1.6; shine.fillStyle = 'rgba(255,214,130,0.95)'; shine.beginPath(); shine.ellipse(x + noise(w.clock * 3, i + 9) * 1.2, 449 - h / 2, 1.6, h / 2, 0, 0, TAU); shine.fill() }
    }
    const stances = w.people.filter(p => p.shown).map(p => ({ p, s: stanceOf(p, w.creature.p) }))
    // Nothing stands on a shelf while it is in somebody's hand.
    const inHand = (t: Thing) => (t.item === 'lantern' && stances.some(({ s }) => s.prop === 'lamp')) || (t.item === 'slice' && stances.some(({ s }) => s.prop === 'cake'))
    for (const t of w.things) if (t.kind !== 'drop' && t.kind !== 'blanket' && !inHand(t) && visible({ x0: Math.min(t.x, t.fx) - 90, x1: Math.max(t.x, t.fx) + 90, y0: Math.min(t.y, t.fy) - 100, y1: Math.max(t.y, t.fy) + 20 })) drawThing(ctx, shine, w, t)
    if (visible(rooms.seeds) || w.pearl > 0) drawPearl(ctx, shine, w)

    for (const { s } of stances) drawPool(ctx, s, s.y)
    // Whoever is in the creature's hands is drawn in front of it, and so, until they look away, is anyone it has just put down.
    const grip = w.creatureShown ? w.creature.grip : null
    const held = grip && stances.find(({ p, s }) => p.broken && Math.hypot(s.x - grip.x, s.y - 40 - grip.y) < 110)
    const front = held ? [held] : w.creatureShown && view.dir < 0 ? stances.filter(({ p }) => p.knows) : []
    for (const one of stances) if (!front.includes(one) && visible({ x0: one.s.x - 120, x1: one.s.x + 120, y0: one.s.y - 140, y1: one.s.y + 20 })) drawPerson(ctx, one.p.name, one.s, w.time)
    for (const t of w.things) if (t.kind === 'blanket') drawThing(ctx, shine, w, t)
    for (const id of inView) if ((id === 'mess' && w.party <= 0) || id === 'bridge') paintFront(ctx, id)

    for (const t of w.things) if (t.kind === 'drop') drawDrop(ctx, shine, w, t)
    if (w.creatureShown) {
      // Nothing of it, not even the tips of its cap, sticks out into space.
      for (const g of [ctx, shine]) { g.save(); g.clip(hull) }
      drawCreature(ctx, shine, w.creature, w.time, look, held ? 'body' : 'all')
      for (const { p, s } of front) drawPerson(ctx, p.name, s, w.time)
      if (held) drawCreature(ctx, shine, w.creature, w.time, look, 'hands')
      ctx.restore(); shine.restore()
    }
    for (const f of w.flares) if (f.home < 1) {
      const at = flarePlace(w, f), gun = w.gun
      const x = lerp(at.x, gun.x, smooth(f.home)), y = lerp(at.y, gun.y, smooth(f.home))
      drawFlare(ctx, shine, { x, y }, f.heat, w.time, f.home > 0 ? { x: lerp(at.x, x, 0.45), y: lerp(at.y, y, 0.45) } : null)
    }
    w.covers.forEach((b, i) => { if (visible(b, 20)) { const r = roomOf(b); if (r === 'garden') cached(`leaves${i}`, { x0: b.x0 - 34, y0: b.y0 - 34, x1: b.x1 + 34, y1: b.y1 + 4 }, step, c => paintLeaves(c, b, i * 97 + 5)) } })

    ctx.save()
    ctx.clip(hull)
    ctx.strokeStyle = '#66738f'; ctx.lineWidth = 3; ctx.stroke(wallPath)
    ctx.fillStyle = '#12151f'; ctx.fill(wallPath)
    ctx.restore()
    if (visible(rooms.engine)) paintMachines(ctx)
    if (visible(rooms.cargo)) paintCrates(ctx)
    drawGaps(ctx, w)

    // Light. Everything adds up on a small canvas that the lens multiplies over the paint.
    lit.fillStyle = '#0c0e16'; lit.fillRect(0, 0, light.width, light.height)
    aim(lit, light.width / W)
    for (const id of inView) {
      const b = rooms[id], on = roomPower(w, id)
      const c = mix([10, 10, 16], fill[id], on)
      lit.fillStyle = css(c); lit.fillRect(b.x0 - 2, b.y0 - 2, b.x1 - b.x0 + 4, b.y1 - b.y0 + 4)
    }
    for (const b of crawlspace) { lit.fillStyle = css(mix([14, 14, 20], [84, 90, 104], w.power)); lit.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0) }
    lit.globalCompositeOperation = 'lighter'
    const pool = (x: number, y: number, r: number, tint: Rgb, level: number) => {
      const g = lit.createRadialGradient(x, y, 0, x, y, r)
      g.addColorStop(0, css(tint, level)); g.addColorStop(0.4, css(tint, level * 0.5)); g.addColorStop(1, css(tint, 0))
      lit.fillStyle = g
    }
    for (const l of lamps) {
      const b = rooms[l.room]
      if (!visible(b)) continue
      const on = roomPower(w, l.room)
      const flicker = l.kind === 'battery' ? 0.8 + 0.2 * Math.sin(w.clock * 1.7 + l.x) : on < 1 && on > 0 ? (hash(Math.floor(w.time * 24) + l.x) > 0.5 ? 1 : 0.3) : 1
      const level = l.level * flicker * (l.kind === 'battery' ? 1 - on : l.kind === 'always' ? 1 : on)
      if (level < 0.02) continue
      lit.save()
      lit.beginPath(); lit.rect(b.x0 - 6, b.y0 - 6, b.x1 - b.x0 + 12, b.y1 - b.y0 + 12); lit.clip()
      pool(l.x, l.y, l.r, l.tint, level)
      lit.fillRect(l.x - l.r, l.y - l.r, l.r * 2, l.r * 2)
      lit.restore()
    }
    if (w.fire > 0) { pool(200, 470, 420, [255, 150, 60], 0.95 * w.fire * (0.88 + noise(w.time * 9, 1) * 0.12)); lit.fill(lightFan(200, 440, 420)) }
    // The creature lights itself, and little else.
    if (w.creatureShown && look === 'self') {
      const c = w.creature, r = 130 * c.size + 34, h = c.spine[3]
      pool(h.x, h.y, r, [255, 226, 190], 0.62 - 0.3 * w.power); lit.fill(lightFan(h.x, h.y, r, 0, Math.PI, 72))
    }
    for (const f of w.flares) if (f.home < 1 && f.heat > 0.05) {
      const at = flarePlace(w, f), k = smooth(f.home), x = lerp(at.x, w.gun.x, k), y = lerp(at.y, w.gun.y, k)
      const px = clamp(x, rooms.medbay.x0 + 4, rooms.medbay.x1 - 4), py = clamp(y, rooms.medbay.y0 + 4, rooms.medbay.y1 - 4)
      pool(px, py, 330, [255, 84, 58], 0.85 * f.heat * (0.85 + noise(w.time * 20, x) * 0.15)); lit.fill(lightFan(px, py, 330, 0, Math.PI, 90))
    }
    for (const t of w.things) if (t.item === 'lantern' && t.t < 0.1 && !inHand(t)) { pool(t.x, t.y - 10, 130, [255, 214, 150], 0.6); lit.fillRect(t.x - 130, t.y - 140, 260, 260) }
    for (const { p, s } of stances) {
      const c = coneOf(s, w.power)
      if (!c || p.broken) continue
      if (c.beam) {
        beam(lit, c, [255, 236, 200], 0.95, 0.12)
        if (s.prop === 'lamp') { pool(joints(s).handF.x, joints(s).handF.y + 12, 190, [255, 214, 150], 0.8); lit.fill(lightFan(joints(s).handF.x, joints(s).handF.y + 4, 190, 0, Math.PI, 72)) }
      }
      if (view.hint > 0 && !p.knows) {
        // Where they look now, and more faintly where they will look a second from now.
        beam(shine, c, c.beam ? [255, 226, 170] : [255, 240, 214], 0.4 * view.hint, 0.16 * view.hint)
        const next = coneOf(stanceAhead(p, 1, view.dir), w.power)
        if (next && (Math.abs(next.x - c.x) > 14 || Math.abs(next.angle - c.angle) > 0.1)) beam(shine, next, [255, 200, 150], 0.13 * view.hint, 0.05 * view.hint)
      }
    }
    // Sound, in the dark, leaves a picture behind it.
    for (const r of w.rings) {
      const reach = r.age * 520, fade = clamp(1.5 - r.age) * 0.9
      if (fade <= 0) continue
      const g = lit.createRadialGradient(r.x, r.y, Math.max(0, reach - 150), r.x, r.y, reach + 26)
      g.addColorStop(0, `rgba(255,214,150,0)`); g.addColorStop(0.8, `rgba(255,220,164,${0.42 * fade})`); g.addColorStop(1, 'rgba(255,214,150,0)')
      lit.fillStyle = g; lit.beginPath(); lit.arc(r.x, r.y, reach + 26, 0, TAU); lit.fill()
      shine.strokeStyle = `rgba(255,226,176,${0.34 * fade * (1 - 0.6 * w.power)})`; shine.lineWidth = 1.6 / scale * (H / 900) * 1.4
      shine.beginPath(); shine.arc(r.x, r.y, reach, 0, TAU); shine.stroke()
    }
    if (w.heard > 0.01 && w.power < 1 && visible(rooms.engine)) {
      // What the hum has touched stays faintly drawn.
      const b = rooms.engine
      lit.fillStyle = css([92, 74, 56], w.heard * (1 - w.power)); lit.fillRect(b.x0, b.y0, b.x1 - b.x0, b.y1 - b.y0)
      shine.save(); shine.beginPath(); shine.rect(b.x0 - 6, b.y0 - 6, b.x1 - b.x0 + 12, b.y1 - b.y0 + 12); shine.clip()
      shine.strokeStyle = `rgba(255,206,140,${0.3 * w.heard * (1 - w.power)})`; shine.lineWidth = 2; shine.stroke(wallPath); shine.restore()
    }
    lit.globalCompositeOperation = 'source-over'

    if (w.aimLine) {
      const { x0, y0, x1, y1, warn } = w.aimLine
      // Old smoke thickens along the line before the flare comes home down it.
      for (let i = 0; i < 26; i++) {
        const u = (i + hash(i * 3)) / 26
        shine.fillStyle = `rgba(255,150,120,${0.3 * warn * (0.6 + hash(i) * 0.4)})`
        shine.beginPath(); shine.arc(lerp(x0, x1, u) + noise(w.clock * 0.6 + i, 1) * 12 * (1 - warn), lerp(y0, y1, u) + noise(w.clock * 0.6 + i, 2) * 14 * (1 - warn), lerp(13, 5, warn), 0, TAU); shine.fill()
      }
      shine.strokeStyle = `rgba(255,236,170,${0.95 * warn})`; shine.lineWidth = 3; shine.setLineDash([10, 7]); shine.lineDashOffset = -w.time * 40; shine.beginPath(); shine.moveTo(x0, y0); shine.lineTo(x1, y1); shine.stroke(); shine.setLineDash([])
    }
    if (look === 'self') drawDust(shine, w, seen.x0, seen.y0, seen.x1, seen.y1)
    for (const { p, s } of stances) { if (p.listening && look === 'self') drawListening(shine, s, w); speech(s, view.dir, scale) }
    if (w.crack) drawCrack(shine, w.crack, scale)
    if (view.stamp) stamp(view.stamp)
    post(paint, light, glow, view.mood)
  }

  function stamp(s: { left: string; right: string }) {
    for (const g of [ctx, shine]) g.setTransform(H(paint) / 900, 0, 0, H(paint) / 900, 0, 0)
    const wide = paint.width / H(paint) * 900
    ctx.fillStyle = 'rgba(4,5,10,0.72)'; ctx.fillRect(50, 44, 24 + s.left.length * 16, 44); ctx.fillRect(wide - 74 - s.right.length * 16, 44, 24 + s.right.length * 16, 44)
    shine.fillStyle = 'rgba(240,250,244,0.95)'; shine.font = '26px "B612 Mono", monospace'; shine.textBaseline = 'top'
    shine.textAlign = 'left'; shine.fillText(s.left, 64, 54)
    shine.textAlign = 'right'; shine.fillText(s.right, wide - 64, 54)
  }
}
const H = (c: HTMLCanvasElement) => c.height

const roomOf = (b: Box): RoomId | undefined => roomIds.find(id => { const r = rooms[id]; return b.x0 >= r.x0 - 1 && b.x1 <= r.x1 + 1 && b.y0 >= r.y0 - 1 && b.y1 <= r.y1 + 1 })

const LEVER = { x: 420, y: 478 }
const drawLever = (c: Ctx, down: number) => {
  c.save(); c.translate(LEVER.x, LEVER.y)
  c.fillStyle = '#2b3342'; c.beginPath(); c.roundRect(-13, -16, 26, 34, 4); c.fill()
  c.rotate(lerp(-1.1, 1.15, smooth(down)))
  c.strokeStyle = '#c7cdd6'; c.lineWidth = 5; c.lineCap = 'round'; c.beginPath(); c.moveTo(0, 0); c.lineTo(34, 0); c.stroke()
  c.fillStyle = '#d8402f'; c.beginPath(); c.arc(37, 0, 6.5, 0, TAU); c.fill()
  c.restore()
}

/** The pearl in its tray: two half shells, shut or open. */
const drawPearl = (c: Ctx, glow: Ctx, w: World) => {
  if (w.pearl < 0) return
  const { x, y } = w.pearlAt, r = 11, open = 1 - smooth(w.pearl)
  for (const side of [1, -1]) {
    c.save(); c.translate(x + side * open * 9, y + open * 5); c.rotate(side * open * 0.9)
    const g = c.createRadialGradient(-3, -5, 1, 0, 0, r * 1.2)
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, '#f7e6dc'); g.addColorStop(0.8, '#d9c3dc'); g.addColorStop(1, '#a9b9d6')
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, r, side > 0 ? -Math.PI / 2 : Math.PI / 2, side > 0 ? Math.PI / 2 : Math.PI * 1.5); c.closePath(); c.fill()
    c.strokeStyle = 'rgba(120,90,120,0.5)'; c.lineWidth = 0.7; c.stroke()
    c.restore()
  }
  if (w.pearl > 0.9) { glow.fillStyle = `rgba(255,236,214,${0.25 + 0.5 * w.creature.hum})`; glow.beginPath(); glow.arc(x, y, r * (0.8 + w.creature.hum * 0.4), 0, TAU); glow.fill() }
}

/** Someone waiting for a sound: rings closing in on their ear. */
const drawListening = (g: Ctx, s: Stance, w: World) => {
  const head = joints(s).head
  for (let i = 0; i < 3; i++) {
    const u = 1 - ((((-w.clock * 0.55 + i / 3) % 1) + 1) % 1)
    g.strokeStyle = `rgba(255,222,160,${0.75 * Math.sin((1 - u) * Math.PI)})`; g.lineWidth = 1.3
    for (const side of [0, Math.PI]) { g.beginPath(); g.arc(head.x, head.y, 13 + u * 26, side - 0.6, side + 0.6); g.stroke() }
  }
}

const drawCrack = (g: Ctx, crack: { x: number; y: number; age: number }, scale: number) => {
  const fade = clamp(1 - crack.age * 1.6)
  if (fade <= 0) return
  g.strokeStyle = `rgba(240,248,255,${0.9 * fade})`; g.lineWidth = 1.6 / scale
  for (let i = 0; i < 9; i++) {
    let a = i / 9 * TAU + hash(i) * 0.5, x = crack.x, y = crack.y
    g.beginPath(); g.moveTo(x, y)
    for (let k = 0; k < 7; k++) { a += (hash(i * 13 + k) - 0.5) * 0.9; const d = (30 + hash(i * 7 + k * 3) * 60) * clamp(crack.age * 14 - k * 0.2); x += Math.cos(a) * d; y += Math.sin(a) * d; g.lineTo(x, y) }
    g.stroke()
  }
}
