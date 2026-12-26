// What people can see. The same cone is used to light the picture and to decide whether the creature was noticed.
import { joints } from './crew.ts'
import type { Person, Stance } from './crew.ts'
import { clamp, turn } from './math.ts'
import { canSee } from './ship.ts'

export type Cone = { x: number; y: number; angle: number; spread: number; range: number; beam: boolean }

export const coneOf = (s: Stance, power: number): Cone | null => {
  if (s.sight < 0.1 || s.shut > 0.5 || Math.abs(s.face) < 0.35) return null
  const j = joints(s)
  if (s.prop === 'torch' || s.prop === 'lamp') {
    // A light in the hand: people look where it points.
    const pitch = s.prop === 'torch' ? Math.atan2(j.handF.y - j.elbowF.y, (j.handF.x - j.elbowF.x) * Math.sign(s.face)) : (s.head * Math.PI) / 180
    return { x: j.handF.x, y: s.prop === 'torch' ? j.handF.y : j.head.y, angle: s.face > 0 ? pitch : Math.PI - pitch, spread: s.prop === 'torch' ? 0.27 : 0.46, range: s.prop === 'torch' ? 430 : 300, beam: true }
  }
  const pitch = (s.head * Math.PI) / 180
  return { x: j.head.x + Math.sign(s.face) * 6, y: j.head.y - 1, angle: s.face > 0 ? pitch : Math.PI - pitch, spread: 0.42, range: (power > 0.5 ? 330 : 130) * s.sight, beam: false }
}

export const inCone = (c: Cone, x: number, y: number) =>
  Math.hypot(x - c.x, y - c.y) < c.range && Math.abs(turn(c.angle, Math.atan2(y - c.y, x - c.x))) < c.spread && canSee(c.x, c.y, x, y)

/** Where a person will be `ahead` seconds from now, as we experience time. */
export const stanceAhead = (p: Person, ahead: number, dir: number): Stance => {
  const n = p.track.length, t = p.t + ahead * dir
  return p.track.at(p.loop ? ((t % n) + n) % n : clamp(t, 0, n))
}
