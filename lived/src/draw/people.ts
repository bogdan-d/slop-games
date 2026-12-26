// Draws one person from a Stance. Six people, one skeleton; the differences are clothes and hair.
import { joints } from '../crew.ts'
import type { Joints, Name, Stance } from '../crew.ts'
import { TAU, clamp, lerp } from '../math.ts'
import type { Vec } from '../math.ts'

type Ctx = CanvasRenderingContext2D
type Outfit = { skin: string; hair: string; top: string; topDark: string; legs: string; legsDark: string; boots: string; trim: string; bulk: number }

const outfits: Record<Name, Outfit> = {
  VIV: { skin: '#c98f6c', hair: '#dfe3e6', top: '#2f4a78', topDark: '#233a60', legs: '#26324a', legsDark: '#1c263a', boots: '#191a22', trim: '#e3b35a', bulk: 1 },
  AYA: { skin: '#e9b892', hair: '#1d1a22', top: '#e2703a', topDark: '#b9552a', legs: '#d3652f', legsDark: '#ab4e24', boots: '#2b2a33', trim: '#f7e3bf', bulk: 0.92 },
  MIM: { skin: '#8d5a3e', hair: '#5a2320', top: '#3fa39a', topDark: '#2f817a', legs: '#37918a', legsDark: '#286d68', boots: '#e8e3d8', trim: '#dff3ee', bulk: 1.08 },
  TUT: { skin: '#dca37c', hair: '#6d4a2c', top: '#8b93a0', topDark: '#6d7480', legs: '#e0a930', legsDark: '#b58622', boots: '#3a2c22', trim: '#4d6f8a', bulk: 1.12 },
  OTTO: { skin: '#eab996', hair: '#efeae0', top: '#c9d4dc', topDark: '#9fb0bc', legs: '#4a5560', legsDark: '#38414a', boots: '#2a2522', trim: '#fbf7ee', bulk: 1.35 },
  AVA: { skin: '#b67a55', hair: '#2b1b22', top: '#b48ad0', topDark: '#8f69aa', legs: '#5c6b4c', legsDark: '#47543a', boots: '#6a4632', trim: '#f3e6b2', bulk: 0.9 },
}

const limb = (ctx: Ctx, a: Vec, b: Vec, c: Vec, upper: number, lower: number, colour: string) => {
  ctx.strokeStyle = colour
  ctx.lineWidth = upper
  ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
  ctx.lineWidth = lower
  ctx.beginPath(); ctx.moveTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.stroke()
}
const dot = (ctx: Ctx, p: Vec, r: number, colour: string) => { ctx.fillStyle = colour; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, TAU); ctx.fill() }

export const drawPool = (ctx: Ctx, s: Stance, floor: number) => {
  if (s.pool <= 0.01) return
  ctx.fillStyle = '#8f0d19'
  ctx.beginPath(); ctx.ellipse(s.x - s.face * 14, floor + 0.5, 40 * s.pool, 3.4 * s.pool, 0, 0, TAU); ctx.fill()
  ctx.fillStyle = '#c42231'
  ctx.beginPath(); ctx.ellipse(s.x - s.face * 20, floor, 20 * s.pool, 1.6 * s.pool, 0, 0, TAU); ctx.fill()
}

export const drawPerson = (ctx: Ctx, name: Name, s: Stance, time: number): Joints => {
  const o = outfits[name], j = joints(s)
  const way = s.face < 0 ? -1 : 1
  ctx.save()
  ctx.lineCap = ctx.lineJoin = 'round'

  const foot = (at: Vec, knee: Vec, colour: string) => {
    const a = Math.atan2(at.y - knee.y, at.x - knee.x)
    const toe = { x: at.x + Math.sin(a) * way * 7 * Math.sign(Math.sin(a) || 1), y: at.y - Math.cos(a) * way * 7 * Math.sign(Math.sin(a) || 1) }
    ctx.strokeStyle = colour; ctx.lineWidth = 6.4
    ctx.beginPath(); ctx.moveTo(at.x, at.y - 1); ctx.lineTo(toe.x, toe.y - 1); ctx.stroke()
  }
  const handProp = (hand: Vec, elbowAt: Vec) => {
    if (s.prop === 'none') return
    const a = Math.atan2(hand.y - elbowAt.y, hand.x - elbowAt.x)
    ctx.save()
    ctx.translate(hand.x, hand.y)
    if (s.prop === 'plate') { ctx.rotate(-0.5 * way); ctx.fillStyle = '#f4efe4'; ctx.beginPath(); ctx.ellipse(way * 6, -4, 10, 7, 0, 0, TAU); ctx.fill(); ctx.strokeStyle = '#7fa3b5'; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.ellipse(way * 6, -4, 7, 4.6, 0, 0, TAU); ctx.stroke() }
    else if (s.prop === 'cake') { ctx.fillStyle = '#f4efe4'; ctx.fillRect(way * 6 - 11, -3, 22, 2.4); ctx.fillStyle = '#f6c9cf'; ctx.fillRect(way * 6 - 7, -12, 14, 4); ctx.fillStyle = '#e8c48c'; ctx.fillRect(way * 6 - 7, -8, 14, 5) }
    else if (s.prop === 'lamp') {
      ctx.strokeStyle = '#4a4438'; ctx.lineWidth = 1.4
      ctx.beginPath(); ctx.arc(0, 5, 5, Math.PI, 0); ctx.stroke()
      ctx.fillStyle = '#4a4438'; ctx.fillRect(-5, 5, 10, 2.5); ctx.fillRect(-5, 17, 10, 3)
      ctx.fillStyle = '#ffe6a6'; ctx.fillRect(-4, 7.5, 8, 9.5)
    } else {
      ctx.rotate(a)
      if (s.prop === 'torch') { ctx.fillStyle = '#39404a'; ctx.fillRect(-2, -2.6, 14, 5.2); ctx.fillStyle = '#ffe9b0'; ctx.fillRect(12, -3.4, 3, 6.8) }
      if (s.prop === 'flaregun') { ctx.fillStyle = '#ff7a30'; ctx.fillRect(-1, -4, 17, 5.4); ctx.fillStyle = '#3a3d44'; ctx.fillRect(14, -4.4, 3, 6.2); ctx.fillStyle = '#ff7a30'; ctx.fillRect(-2, -2, 5, 9) }
    }
    ctx.restore()
  }

  // Far arm and leg.
  limb(ctx, j.chest, j.elbowB, j.handB, 7.4, 6.2, o.topDark)
  dot(ctx, j.handB, 3.3, o.skin)
  limb(ctx, j.hip, j.kneeB, j.footB, 9.6, 7.6, o.legsDark)
  foot(j.footB, j.kneeB, o.boots)

  // Torso: a tapered tube from hip to neck.
  const up = { x: j.neck.x - j.hip.x, y: j.neck.y - j.hip.y }
  const len = Math.hypot(up.x, up.y) || 1
  const n = { x: up.y / len, y: -up.x / len }
  const along = (t: number, w: number): Vec => ({ x: j.hip.x + up.x * t + n.x * w * way, y: j.hip.y + up.y * t + n.y * w * way })
  const b = o.bulk
  const torso = (pts: Vec[], colour: string) => {
    ctx.fillStyle = colour
    ctx.beginPath()
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; if (i === 0) { const z = pts[pts.length - 1]; ctx.moveTo((z.x + p.x) / 2, (z.y + p.y) / 2) } ctx.quadraticCurveTo(p.x, p.y, m.x, m.y) })
    ctx.closePath(); ctx.fill()
  }
  // `n` points behind the person when upright, so negative widths are the chest side.
  torso([along(-0.16, 8 * b), along(-0.16, -8.5 * b), along(0.35, -10.5 * b), along(0.9, -9), along(1.08, -3), along(1.08, 4), along(0.9, 8.5), along(0.35, 8.5 * b)], name === 'TUT' ? o.legs : o.top)
  if (name === 'TUT') torso([along(0.62, 9), along(0.62, -10), along(0.95, -8.5), along(1.08, -3), along(1.08, 4), along(0.95, 8)], o.top)
  if (name === 'OTTO') { torso([along(-0.5, -11), along(-0.5, 0), along(0.72, -1), along(0.78, -11), along(0.3, -15.5)], o.trim) }

  // Near leg.
  limb(ctx, j.hip, j.kneeF, j.footF, 10.2, 8, o.legs)
  foot(j.footF, j.kneeF, o.boots)

  if (name === 'VIV') {
    // Coat tails follow the near thigh.
    const k = { x: lerp(j.hip.x, j.kneeF.x, 0.75), y: lerp(j.hip.y, j.kneeF.y, 0.75) }, kb = { x: lerp(j.hip.x, j.kneeB.x, 0.85), y: lerp(j.hip.y, j.kneeB.y, 0.85) }
    torso([along(0.3, 9), along(0.3, -9), { x: k.x + way * 6, y: k.y + 2 }, { x: kb.x - way * 6, y: kb.y + 3 }], o.top)
    ctx.fillStyle = o.trim
    for (const t of [0.25, 0.5, 0.75]) dot(ctx, along(t, -6.5), 1.2, o.trim)
  }
  if (name === 'AYA') { ctx.strokeStyle = o.trim; ctx.lineWidth = 1.6; const a = along(0.95, -5), c = along(0, -5); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y); ctx.stroke() }
  if (name === 'MIM') { ctx.strokeStyle = o.trim; ctx.lineWidth = 1.5; const a = along(1.02, -4), c = along(0.7, -7.5), d = along(0.98, 2); ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.quadraticCurveTo(c.x, c.y, a.x, a.y); ctx.stroke() }

  if (s.wound > 0.01) {
    const at = along(0.62, -4)
    ctx.fillStyle = '#7c0a14'
    ctx.beginPath(); ctx.ellipse(at.x, at.y, 9 * s.wound, 7 * s.wound, 0.4, 0, TAU); ctx.fill()
    ctx.fillStyle = '#c42231'
    ctx.beginPath(); ctx.ellipse(at.x + 1, at.y - 1, 5.5 * s.wound, 3.6 * s.wound, 0.7, 0, TAU); ctx.fill()
  }

  drawHead(ctx, name, o, s, j, way, time)

  // Near arm last.
  limb(ctx, j.chest, j.elbowF, j.handF, 7.8, 6.4, o.top)
  if (name === 'OTTO' || name === 'TUT') limb(ctx, { x: lerp(j.elbowF.x, j.handF.x, 0.25), y: lerp(j.elbowF.y, j.handF.y, 0.25) }, j.handF, j.handF, 5.8, 5.4, o.skin)
  handProp(j.handF, j.elbowF)
  dot(ctx, j.handF, 3.5, o.skin)
  ctx.restore()
  return j
}

const drawHead = (ctx: Ctx, name: Name, o: Outfit, s: Stance, j: Joints, way: number, time: number) => {
  ctx.strokeStyle = o.skin; ctx.lineWidth = 6
  ctx.beginPath(); ctx.moveTo(j.neck.x, j.neck.y); ctx.lineTo(j.head.x, j.head.y); ctx.stroke()
  ctx.save()
  ctx.translate(j.head.x, j.head.y)
  ctx.scale(Math.abs(s.face) < 0.15 ? 0.15 * way : s.face, 1)
  ctx.rotate(s.head * Math.PI / 180)
  // From here x points where they look and y points down.
  const r = 10.8
  const hair = (draw: () => void) => { ctx.fillStyle = o.hair; ctx.beginPath(); draw(); ctx.fill() }
  if (name === 'AVA') { hair(() => { ctx.ellipse(-4, 2, 10, 12.5, 0, 0, TAU) }); ctx.strokeStyle = o.hair; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(-9, 8); ctx.quadraticCurveTo(-16, 20, -11, 34); ctx.stroke(); dot(ctx, { x: -11, y: 35 }, 2.4, o.trim) }
  if (name === 'VIV') hair(() => { ctx.ellipse(-2.5, 1.5, 12, 12.5, 0, 0, TAU) })
  if (name === 'MIM') hair(() => { for (let i = 0; i < 9; i++) { const a = Math.PI * 0.62 + i * 0.36; ctx.moveTo(Math.cos(a) * 9, Math.sin(a) * 9); ctx.arc(Math.cos(a) * 9 - 1, Math.sin(a) * 9 - 1.5, 5.4, 0, TAU) } })

  ctx.fillStyle = o.skin
  ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill()
  ctx.beginPath(); ctx.ellipse(r - 0.4, 1.4, 2.4, 1.9, 0, 0, TAU); ctx.fill()

  if (name === 'AYA') hair(() => { ctx.arc(-0.6, -1.2, r + 0.7, Math.PI * 0.98, Math.PI * 1.82); ctx.quadraticCurveTo(2, -4, -4, -2); ctx.quadraticCurveTo(-7, 4, -9, 6) })
  if (name === 'VIV') hair(() => { ctx.arc(-0.4, -0.8, r + 0.9, Math.PI * 0.8, Math.PI * 1.86); ctx.quadraticCurveTo(3, -8, -1, -5); ctx.quadraticCurveTo(-5, 0, -5, 8) })
  if (name === 'MIM') hair(() => { ctx.arc(-1, -2.5, r - 0.2, Math.PI * 1.02, Math.PI * 1.8); ctx.quadraticCurveTo(0, -5, -8, 0) })
  if (name === 'AVA') hair(() => { ctx.arc(-0.4, -0.8, r + 0.8, Math.PI * 0.86, Math.PI * 1.84); ctx.quadraticCurveTo(1, -8, -5, 1) })
  if (name === 'TUT') {
    hair(() => { ctx.moveTo(-7, 2); ctx.quadraticCurveTo(-4, 5, 2, 4.4); ctx.quadraticCurveTo(8, 3, 10, 4); ctx.quadraticCurveTo(10, 15, 1, 14); ctx.quadraticCurveTo(-8, 12, -7, 2) })
    // A knitted hat, pulled down over the ears.
    ctx.fillStyle = o.trim
    ctx.beginPath(); ctx.arc(-0.6, -3.6, r + 0.8, Math.PI, 0); ctx.closePath(); ctx.fill()
    ctx.beginPath(); ctx.arc(-1.4, -15.6, 2.7, 0, TAU); ctx.fill()
    ctx.fillStyle = '#3c5870'; ctx.beginPath(); ctx.roundRect(-r - 1.8, -6.6, r * 2 + 2.6, 4.8, 2); ctx.fill()
  }
  if (name === 'OTTO') {
    hair(() => { ctx.ellipse(-8.5, 2, 3, 5, 0.2, 0, TAU) })
    hair(() => { ctx.moveTo(3, 3.4); ctx.quadraticCurveTo(8, 2, 13, 6.4); ctx.quadraticCurveTo(8, 7.4, 6.4, 5.4); ctx.quadraticCurveTo(4, 8.4, -1, 6.6); ctx.quadraticCurveTo(0, 3.6, 3, 3.4) })
  }
  if (name === 'AYA') { ctx.strokeStyle = '#3a3d47'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(-1, -1, r + 1.6, Math.PI * 1.05, Math.PI * 1.55); ctx.stroke(); ctx.fillStyle = '#3a3d47'; ctx.fillRect(-4, -2, 5, 7) }

  // Face.
  const open = 1 - s.shut
  const blink = open > 0.5 && (time / 3.7 + name.charCodeAt(0) * 0.37) % 1 > 0.97 ? 0.1 : open
  for (const x of [2.2, 7.4]) {
    const wide = clamp(s.fear)
    if (blink < 0.35) {
      ctx.strokeStyle = 'rgba(40,20,20,0.85)'; ctx.lineWidth = 1.1
      ctx.beginPath(); ctx.arc(x, -2, 1.9, 0.2, Math.PI - 0.2); ctx.stroke()
    } else {
      if (wide > 0.2) { ctx.fillStyle = '#fbf6ee'; ctx.beginPath(); ctx.ellipse(x, -2, lerp(1.4, 2.7, wide), lerp(1.8, 3.5, wide) * blink, 0, 0, TAU); ctx.fill() }
      ctx.fillStyle = '#22151a'
      ctx.beginPath(); ctx.ellipse(x + 0.5, -2, lerp(1.35, 1, wide), lerp(1.9, 1.1, wide) * blink, 0, 0, TAU); ctx.fill()
    }
    ctx.strokeStyle = name === 'VIV' || name === 'OTTO' ? '#b9b2a6' : o.hair
    ctx.lineWidth = 1.2
    const rise = -6.2 - wide * 1.6
    const tilt = s.smile < 0 ? (x < 5 ? 1 : -1) * 1.1 : 0
    ctx.beginPath(); ctx.moveTo(x - 2, rise + tilt * 0.8); ctx.lineTo(x + 2, rise - tilt * 0.8); ctx.stroke()
    if (s.tears > 0.05) { ctx.fillStyle = `rgba(190,225,255,${0.9 * s.tears})`; const fall = (time * 0.9 + x) % 1; ctx.beginPath(); ctx.ellipse(x, 1 + fall * 6, 0.9, 1.5, 0, 0, TAU); ctx.fill() }
  }
  if (name === 'AVA') { ctx.strokeStyle = '#efe6c8'; ctx.lineWidth = 0.9; for (const x of [2.2, 7.6]) { ctx.beginPath(); ctx.arc(x, -1.8, 3.2, 0, TAU); ctx.stroke() } }
  if (name !== 'OTTO') {
    const gape = clamp(s.fear - 0.55) * 2.2 * open
    if (gape > 0.1) { ctx.fillStyle = '#4a1218'; ctx.beginPath(); ctx.ellipse(5, 6, 2.2, 1 + 2.4 * gape, 0, 0, TAU); ctx.fill() }
    else { ctx.strokeStyle = name === 'TUT' ? '#e8b6a0' : 'rgba(90,30,30,0.8)'; ctx.lineWidth = 1.1; const k = s.smile * 2.2; ctx.beginPath(); ctx.moveTo(2.4, 5.4 - k * 0.3); ctx.quadraticCurveTo(5, 5.4 + k, 7.8, 5.4 - k * 0.3); ctx.stroke() }
  } else if (s.fear > 0.6 && open > 0.5) { ctx.fillStyle = '#4a1218'; ctx.beginPath(); ctx.ellipse(6, 9, 2, 2.4, 0, 0, TAU); ctx.fill() }
  ctx.restore()
}
