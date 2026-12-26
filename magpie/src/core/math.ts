import * as THREE from 'three';

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (t: number): number => t * t * (3 - 2 * t);

/** Frame-rate independent easing: closes 63% of the gap every `tau` seconds. */
export const approach = (from: number, to: number, tau: number, dt: number): number => to + (from - to) * Math.exp(-dt / tau);
export const approachVec = (from: THREE.Vector3, to: THREE.Vector3, tau: number, dt: number): THREE.Vector3 =>
  from.lerp(to, 1 - Math.exp(-dt / tau));

export const rand = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);
export const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;

export const onSphere = (out: THREE.Vector3, radius = 1): THREE.Vector3 => out.randomDirection().multiplyScalar(radius);

const d = new THREE.Vector3();
const m = new THREE.Vector3();

/** How far along the move from `a` to `b` (0 to 1) it first touches the sphere, or -1 for a miss. */
export function sweep(a: THREE.Vector3, b: THREE.Vector3, centre: THREE.Vector3, radius: number): number {
  m.subVectors(a, centre);
  const c = m.lengthSq() - radius * radius;
  if (c <= 0) return 0;
  d.subVectors(b, a);
  const half = m.dot(d);
  const len = d.lengthSq();
  if (half >= 0 || len === 0) return -1;
  const disc = half * half - len * c;
  if (disc < 0) return -1;
  const t = (-half - Math.sqrt(disc)) / len;
  return t <= 1 ? t : -1;
}

/** Closest point to `p` on the segment from `a` to `b`. */
export function closest(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  d.subVectors(b, a);
  const t = clamp(m.subVectors(p, a).dot(d) / (d.lengthSq() || 1), 0, 1);
  return out.copy(a).addScaledVector(d, t);
}

/** Where to aim so a shot at `speed` from `from` meets a target moving at `velocity`. Falls back to the target itself. */
export function intercept(from: THREE.Vector3, target: THREE.Vector3, velocity: THREE.Vector3, speed: number, out: THREE.Vector3): THREE.Vector3 {
  m.subVectors(target, from);
  const a = velocity.lengthSq() - speed * speed;
  const b = m.dot(velocity);
  const c = m.lengthSq();
  const disc = b * b - a * c;
  const t = disc < 0 || Math.abs(a) < 1e-6 ? 0 : (-b - Math.sqrt(disc)) / a;
  return out.copy(target).addScaledVector(velocity, t > 0 && t < 5 ? t : 0);
}

const [e1, e2, e3] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
/**
 * Angle from the crosshair to the nearest point on the line from a foe to where a shot would meet it.
 * Aiming at the foe, ahead of it, or anywhere between all count, so nobody has to learn to lead.
 */
export function aimError(eye: THREE.Vector3, forward: THREE.Vector3, foe: THREE.Vector3, meet: THREE.Vector3): number {
  e1.subVectors(foe, eye).normalize();
  e2.subVectors(meet, eye).normalize();
  // For the few degrees that matter the sphere of directions is flat enough to treat this as a segment.
  e3.subVectors(e2, e1);
  const t = clamp((forward.dot(e3) - e1.dot(e3)) / (e3.lengthSq() || 1), 0, 1);
  return e1.addScaledVector(e3, t).angleTo(forward);
}

const UP = new THREE.Vector3(0, 1, 0);
const ORIGIN = new THREE.Vector3();
const basis = new THREE.Matrix4();

/** Orientation whose nose (-Z) points along `dir`. */
export const facing = (dir: THREE.Vector3, out: THREE.Quaternion, up = UP): THREE.Quaternion =>
  out.setFromRotationMatrix(basis.lookAt(ORIGIN, dir, up));
