import * as THREE from 'three';
import { BONE, EMBER, GOLD, hdr } from '../art/palette.ts';
import { onSphere, rand } from '../core/math.ts';
import { settings } from '../core/settings.ts';
import { Lines } from './lines.ts';
import { Particles, type Puff } from './particles.ts';

const CHUNKS = 260;
const LIGHTS = 4;
const STILL = new THREE.Vector3();

interface Chunk {
  at: THREE.Vector3;
  velocity: THREE.Vector3;
  axis: THREE.Vector3;
  angle: number;
  spin: number;
  /** Half its length, height and depth. */
  shape: THREE.Vector3;
  life: number;
  color: THREE.Color;
  /** 1 red hot, 0 cold. */
  heat: number;
}

/** A rough splinter. Tumbling pieces with regular sides look like dice. */
function splinter(): THREE.BufferGeometry {
  const geometry = new THREE.IcosahedronGeometry(1, 0);
  const corners = geometry.getAttribute('position');
  const v = new THREE.Vector3();
  for (let i = 0; i < corners.count; i++) {
    v.fromBufferAttribute(corners, i);
    // Every corner belongs to five faces and has to move the same way in each.
    const reach = 0.5 + 0.8 * Math.abs(Math.sin(v.x * 12.9 + v.y * 78.2 + v.z * 37.7));
    corners.setXYZ(i, v.x * reach, v.y * reach, v.z * reach);
  }
  return geometry;
}
const HOT = hdr(EMBER, 6);

// Fire covers what is behind it instead of adding up, or ten billows would burn out to plain white.
const SMOKE: Puff = { kind: 'fire', color: hdr(EMBER, 2.2), life: 1.3, size: 0.5, end: 1.5, drag: 2.6, opacity: 0.94 };
const DUST: Puff = { kind: 'fire', color: new THREE.Color(0.16, 0.15, 0.17), life: 1.8, size: 0.6, end: 2.2, drag: 2, opacity: 0.7 };
const SHOCK: Puff = { kind: 'ring', color: hdr(BONE, 0.32), life: 0.45, size: 0.4, end: 5 };
const GLINT: Puff = { kind: 'glint', color: hdr(GOLD, 3), life: 0.45, size: 1, end: 1.6 };

/** Looks that vary only by colour, made once per colour. */
const tinted = (make: (hex: number) => Puff): ((hex: number) => Puff) => {
  const made = new Map<number, Puff>();
  return (hex) => made.get(hex) ?? (made.set(hex, make(hex)), made.get(hex)!);
};
const burst = tinted((hex) => ({ kind: 'glow', color: hdr(hex, 2), life: 0.2, size: 3, end: 1.2 }));
const spark = tinted((hex) => ({ kind: 'spark', color: hdr(hex, 6), life: 0.9, size: 0.3, drag: 1.7, stretch: 0.07 }));
const ember = tinted((hex) => ({ kind: 'glow', color: hdr(hex, 3), life: 0.5, size: 1, end: 0.2, drag: 1.5 }));

/** Everything that exists only to be looked at. The rules of the game never read from here. */
export class Fx {
  readonly root = new THREE.Group();
  readonly lines = new Lines();
  readonly particles = new Particles();
  /** 0 to 1. The camera reads this and it calms by itself. */
  shake = 0;

  private readonly chunks: Chunk[] = [];
  private readonly chunkMesh: THREE.InstancedMesh;
  /** When the last few white-hot explosions went off. */
  private readonly hot: number[] = [];
  private readonly lights = Array.from({ length: LIGHTS }, () => new THREE.PointLight(0xffffff, 0, 400, 1.6));
  private light = 0;

  constructor() {
    this.chunkMesh = new THREE.InstancedMesh(splinter(), new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.2, flatShading: true }), CHUNKS);
    this.chunkMesh.frustumCulled = false;
    this.root.add(this.lines.mesh, this.particles.mesh, this.chunkMesh, ...this.lights);
  }

  /** A fireball. `size` is roughly its radius in metres. */
  explode(at: THREE.Vector3, size: number, hex = EMBER, drift = STILL): void {
    const p = this.particles;
    const v = new THREE.Vector3();
    if (this.mayFlash()) p.emit(at, drift, burst(hex), size);
    p.emit(at, drift, SHOCK, size);
    const fires = Math.min(18, 6 + size * 0.5);
    for (let i = 0; i < fires; i++) p.emit(at, onSphere(v, rand(0.3, 1.5) * size).add(drift), SMOKE, size * rand(0.7, 1.2));
    const sparks = Math.min(70, 16 + size * 2.5);
    for (let i = 0; i < sparks; i++) p.emit(at, onSphere(v, rand(2, 7) * (size + 4)).add(drift), spark(i % 3 ? hex : GOLD), 0.7 + size * 0.05);
    this.flare(at, hex, size * 420);
  }

  /** At most three white-hot cores in any second, so a chain reaction is a ripple and not a strobe. */
  private mayFlash(): boolean {
    const now = performance.now();
    while (this.hot.length && now - this.hot[0]! > 1000) this.hot.shift();
    if (!settings.flashes || this.hot.length >= 3) return false;
    this.hot.push(now);
    return true;
  }

  /** Something breaking: dust and tumbling splinters in its own colour. `heat` 1 is torn metal, which glows until it cools. */
  shatter(at: THREE.Vector3, size: number, color: THREE.Color, drift = STILL, heat = 0): void {
    const v = new THREE.Vector3();
    const dust = Math.min(12, 4 + size * 0.4);
    for (let i = 0; i < dust; i++) this.particles.emit(at, onSphere(v, rand(0.2, 1.1) * size).add(drift), DUST, size * rand(0.6, 1));
    const pieces = Math.min(26, 6 + size);
    for (let i = 0; i < pieces; i++) this.chunk(at, onSphere(v, rand(0.8, 3.2) * (size + 3)).add(drift), size * rand(0.06, 0.2), color, heat);
  }

  /** A shot landing. `out` points away from the surface. */
  impact(at: THREE.Vector3, out: THREE.Vector3, hex: number, strength = 1): void {
    const v = new THREE.Vector3();
    this.particles.emit(at, STILL, burst(hex), 0.5 * strength);
    for (let i = 0; i < 5 + strength * 4; i++) this.particles.emit(at, onSphere(v, rand(10, 40)).addScaledVector(out, rand(10, 45)), spark(hex), 0.5 + strength * 0.2);
  }

  glint(at: THREE.Vector3, size: number): void {
    this.particles.emit(at, STILL, GLINT, size);
  }

  /** One puff of an exhaust or trail. */
  trail(at: THREE.Vector3, velocity: THREE.Vector3, hex: number, size: number): void {
    this.particles.emit(at, velocity, ember(hex), size);
  }

  sparks(at: THREE.Vector3, count: number, speed: number, hex: number, drift = STILL): void {
    const v = new THREE.Vector3();
    for (let i = 0; i < count; i++) this.particles.emit(at, onSphere(v, rand(0.3, 1) * speed).add(drift), spark(hex));
  }

  /** A short light that touches everything nearby. */
  flare(at: THREE.Vector3, hex: number, power: number): void {
    const light = this.lights[(this.light = (this.light + 1) % LIGHTS)]!;
    light.position.copy(at);
    light.color.setHex(hex);
    light.intensity = Math.max(light.intensity, power);
  }

  jolt(amount: number): void {
    this.shake = Math.min(1, this.shake + amount);
  }

  private chunk(at: THREE.Vector3, velocity: THREE.Vector3, size: number, color: THREE.Color, heat: number): void {
    if (this.chunks.length >= CHUNKS) this.chunks.shift();
    this.chunks.push({ at: at.clone(), velocity: velocity.clone(), axis: onSphere(new THREE.Vector3()), angle: 0, spin: rand(1, 7), shape: new THREE.Vector3(1.3, rand(0.25, 0.8), rand(0.4, 1)).multiplyScalar(size), life: rand(1.6, 3.4), color, heat: heat * rand(0.6, 1) });
  }

  private clock = 0;
  /**
   * `dt` is world time, `real` is wall time. Effects keep a clock of their own that never goes back:
   * a new sector starts at zero, and old sparks must not come alive again when it gets to their hour.
   */
  update(dt: number, real: number): void {
    this.clock += dt;
    this.shake = Math.max(0, this.shake - real * 1.7);
    for (const light of this.lights) light.intensity *= Math.exp(-dt * 9);
    const [q, s, m, tint] = [new THREE.Quaternion(), new THREE.Vector3(), new THREE.Matrix4(), new THREE.Color()];
    for (let i = this.chunks.length - 1; i >= 0; i--) {
      const c = this.chunks[i]!;
      c.life -= dt;
      if (c.life <= 0) this.chunks.splice(i, 1);
    }
    this.chunks.forEach((c, i) => {
      c.at.addScaledVector(c.velocity, dt);
      c.angle += c.spin * dt;
      c.heat *= Math.exp(-dt / 0.45);
      this.chunkMesh.setMatrixAt(i, m.compose(c.at, q.setFromAxisAngle(c.axis, c.angle), s.copy(c.shape).multiplyScalar(Math.min(1, c.life * 2))));
      this.chunkMesh.setColorAt(i, tint.copy(c.color).lerp(HOT, c.heat));
    });
    this.chunkMesh.count = this.chunks.length;
    this.chunkMesh.instanceMatrix.needsUpdate = true;
    if (this.chunkMesh.instanceColor) this.chunkMesh.instanceColor.needsUpdate = true;
    this.particles.update(this.clock);
    this.lines.flush();
  }

  /** Everything gone, including what is still burning. */
  clear(): void {
    this.clock += 100;
    for (const light of this.lights) light.intensity = 0;
    this.chunks.length = 0;
    this.shake = 0;
  }
}
