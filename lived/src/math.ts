export type Vec = { x: number; y: number }

export const TAU = Math.PI * 2

export const clamp = (v: number, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v)
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (t: number) => { const u = clamp(t); return u * u * (3 - 2 * u) }
/** Smoothstep of `v` between two edges (edges may be given high to low). */
export const ramp = (lo: number, hi: number, v: number) => smooth((v - lo) / (hi - lo))
/** Frame-rate independent approach: `rate` is roughly "how many times per second". */
export const damp = (a: number, b: number, rate: number, dt: number) => lerp(b, a, Math.exp(-rate * dt))
export const mod = (v: number, n: number) => ((v % n) + n) % n
export const dist = (ax: number, ay: number, bx: number, by: number) => Math.hypot(ax - bx, ay - by)
/** Signed shortest turn from angle a to angle b. */
export const turn = (a: number, b: number) => mod(b - a + Math.PI, TAU) - Math.PI

/** Deterministic 0..1 value for an integer-ish seed. */
export const hash = (n: number) => {
  let h = Math.imul(Math.floor(n) ^ 0x9e3779b9, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

/** Smooth 1D value noise in -1..1. */
export const noise = (x: number, seed = 0) => {
  const i = Math.floor(x)
  return lerp(hash(i + seed * 131), hash(i + 1 + seed * 131), smooth(x - i)) * 2 - 1
}

export type Rgb = readonly [number, number, number]
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
export const css = (c: Rgb, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`
export const hex = (h: string): Rgb => {
  const n = parseInt(h.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
