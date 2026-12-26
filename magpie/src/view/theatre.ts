import * as THREE from 'three';
import { buildEgg, buildHorn, buildMask, buildSerpent } from '../art/bosses.ts';
import { buildKeeper } from '../art/keepers.ts';
import type { Model } from '../art/kit.ts';
import { buildFledgling, buildMagpie } from '../art/magpie.ts';
import { buildPadlock } from '../art/padlock.ts';
import { BLUE, BONE, EMBER, GOLD, hdr, TEAL, VIOLET } from '../art/palette.ts';
import { buildProp, shardGeometry, shardMaterial } from '../art/props.ts';
import type { RockKind } from '../art/rocks.ts';
import { approach, clamp, closest, onSphere, rand } from '../core/math.ts';
import { settings } from '../core/settings.ts';
import type { Fx } from '../fx/fx.ts';
import type { Beam, Body, Cause } from '../play/types.ts';
import type { World } from '../play/world.ts';
import { RockView } from './rocks.ts';

interface Look {
  model: Model;
  pose(time: number, charge: number): void;
}
interface Actor extends Look {
  key: string;
  /** How wound up it looks. */
  charge: number;
}

/** Everything that can turn up in any sector, and what only the two bosses need. */
export const CAST = ['mite', 'shrike', 'beater', 'fowler', 'warden', 'turret', 'snare', 'lantern', 'padlock', 'wreck:0', 'wreck:1', 'wreck:2', 'halo', 'relic:0', 'relic:1', 'relic:2', 'relic:3', 'ring', 'gate', 'repair', 'cell', 'overdrive', 'mirror', 'wingman', 'missile:0', 'missile:1', 'pearl', 'fledgling'];
export const BOSS_CAST: Partial<Record<string, string[]>> = { birth: ['egg', 'serpent:head', 'serpent:body', 'serpent:tail'], devil: ['mask', 'horn:left', 'horn:right', 'self'] };

/** What sinks into the haze with distance. Everything else keeps its full contrast. */
const SCENERY = new Set(['wreck', 'halo']);

const still = { pose(): void {} };
/** Which model shows a body. The key also names the pool that used models return to. */
function lookOf(b: Body, w: World): string {
  switch (b.kind.name) {
    case 'serpent': {
      const links = w.marks.filter((m) => m.kind === b.kind && m.hp > 0);
      return links[0] === b ? 'serpent:head' : links[links.length - 1] === b ? 'serpent:tail' : 'serpent:body';
    }
    case 'horn': {
      const mask = w.bodies.find((o) => o.kind.name === 'mask');
      return mask && new THREE.Vector3(1, 0, 0).applyQuaternion(mask.facing).dot(b.at.clone().sub(mask.at)) < 0 ? 'horn:left' : 'horn:right';
    }
    case 'missile': return b.side === 'us' ? 'missile:0' : 'missile:1';
    case 'relic': return `relic:${b.id % 4}`;
    case 'wreck': return `wreck:${b.id % 3}`;
    default: return b.kind.name;
  }
}
function build(key: string): Look {
  const [name, variant] = key.split(':');
  const posed = <M extends Model & { pose(time: number, charge: number): void }>(model: M): Look => ({ model, pose: (t, c) => model.pose(t, c) });
  switch (name) {
    case 'mite': case 'shrike': case 'beater': case 'fowler': case 'warden': case 'turret': case 'snare': case 'lantern': return posed(buildKeeper(name));
    case 'egg': return posed(buildEgg());
    case 'serpent': return posed(buildSerpent(variant as 'head' | 'body' | 'tail'));
    case 'mask': return posed(buildMask());
    case 'horn': return posed(buildHorn(variant === 'left' ? -1 : 1));
    case 'self': return hisOwnSelf();
    case 'fledgling': return { model: buildFledgling(), ...still };
    case 'padlock': return { model: buildPadlock(), ...still };
    case 'wreck': case 'halo': case 'relic': case 'ring': case 'gate': case 'repair': case 'cell': case 'overdrive': case 'mirror': case 'wingman': case 'missile': case 'pearl':
      return posed(buildProp(name, Number(variant ?? 0)));
    default: throw new Error(`No model for ${key}`);
  }
}

/** Your own ship, more than twice the size, rearing up like a bird about to strike: nose on, wings are only a line. */
function hisOwnSelf(): Look {
  const ship = buildMagpie('devil');
  const root = new THREE.Group().add(ship.root);
  ship.root.scale.setScalar(2.4);
  return {
    model: { ...ship, root, engines: ship.engines.map((e) => e.clone().multiplyScalar(2.4)) },
    pose: (time) => void ship.root.rotation.set(0.75 + Math.sin(time * 1.3) * 0.12, 0, Math.sin(time * 0.8) * 0.4),
  };
}

const SHOT: Partial<Record<Cause, { color: THREE.Color; width: number; trail: number }>> = {
  pulse: { color: hdr(TEAL, 5), width: 0.42, trail: 0.06 },
  scatter: { color: hdr(BLUE, 5), width: 0.36, trail: 0.045 },
  wing: { color: hdr(TEAL, 3), width: 0.25, trail: 0.04 },
  mirror: { color: hdr(BONE, 5), width: 0.6, trail: 0.03 },
};
const LINE: Record<Exclude<Beam['look'], 'arc' | 'tether'>, { color: THREE.Color; core: THREE.Color; width: number }> = {
  fence: { color: hdr(EMBER, 2.2), core: hdr(0xffd0a0, 4), width: 1.6 },
  aim: { color: hdr(EMBER, 2.6), core: hdr(EMBER, 0), width: 0.22 },
  snipe: { color: hdr(EMBER, 5), core: hdr(0xffffff, 5), width: 2 },
  ward: { color: hdr(GOLD, 1), core: hdr(GOLD, 0), width: 0.5 },
};
const ARC = hdr(TEAL, 5);
const ARC_WARM = hdr(VIOLET, 4);
const TETHER = hdr(VIOLET, 3.4);
const MAX_ORBS = 420;
const MAX_SLIVERS = 500;

interface Sliver {
  at: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  spin: number;
  silver: boolean;
}

/** Turns the state of the world into things to look at. */
export class Theatre {
  readonly root = new THREE.Group();
  /** Called when a sliver of treasure reaches the ship. */
  onSliver: () => void = () => {};

  private readonly fx: Fx;
  private readonly actors = new Map<number, Actor>();
  private readonly pool = new Map<string, Look[]>();
  private plain: RockView;
  private lively: RockView | null = null;
  private readonly orbs = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 3), hotShot(), MAX_ORBS);
  private readonly slivers: Sliver[] = [];
  private readonly sliverMesh = new THREE.InstancedMesh(shardGeometry(), shardMaterial(), MAX_SLIVERS);
  private readonly flashes: { from: THREE.Vector3; to: THREE.Vector3; color: THREE.Color; width: number; left: number; life: number }[] = [];
  private smoke = 0;

  constructor(fx: Fx) {
    this.fx = fx;
    this.plain = new RockView('stone');
    for (const mesh of [this.orbs, this.sliverMesh]) {
      mesh.frustumCulled = false;
      mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    }
    this.root.add(this.orbs, this.sliverMesh, this.plain.root);
  }

  /** New sector, new rock. In volatile places the giants are plain rock, so cover never looks like a bomb. */
  setRock(kind: RockKind): void {
    for (const view of [this.plain, this.lively]) {
      view?.root.removeFromParent();
      view?.dispose();
    }
    const volatile = kind === 'crystal' || kind === 'magma';
    this.plain = new RockView(kind === 'crystal' ? 'stone' : kind === 'magma' ? 'obsidian' : kind);
    this.lively = volatile ? new RockView(kind) : null;
    this.root.add(this.plain.root);
    if (this.lively) this.root.add(this.lively.root);
  }

  private take(key: string): Actor {
    const made = this.pool.get(key)?.pop() ?? build(key);
    if (!SCENERY.has(key.split(':')[0]!)) made.model.root.traverse((o) => o instanceof THREE.Mesh && (o.material.fog = false));
    return { ...made, key, charge: 0 };
  }

  private retire(id: number): void {
    this.shelve(this.actors.get(id)!);
    this.actors.delete(id);
  }

  /** Back to the pool, as good as new. */
  private shelve({ key, model, pose }: Actor): void {
    model.root.removeFromParent();
    model.root.scale.setScalar(1);
    model.flash(0);
    this.pool.set(key, [...(this.pool.get(key) ?? []), { model, pose }]);
  }

  /**
   * Puts one of each on stage in front of the camera, to be drawn once behind a curtain, so that neither the models
   * nor their shaders are made in the middle of a fight.
   */
  parade(keys: readonly string[], camera: THREE.Camera): void {
    this.guests = keys.map((key, i) => {
      const actor = this.take(key);
      actor.model.root.position.set(((i % 6) - 2.5) * 40, (Math.floor(i / 6) - 1.5) * 40, -260).applyMatrix4(camera.matrixWorld);
      this.root.add(actor.model.root);
      return actor;
    });
    for (const mesh of [this.orbs, this.sliverMesh]) {
      mesh.setMatrixAt(0, this.m.makeTranslation(0, 0, -100).premultiply(camera.matrixWorld));
      mesh.count = 1;
    }
  }
  private guests: Actor[] = [];

  /** Sends the parade off. */
  dismiss(): void {
    for (const guest of this.guests.splice(0)) this.shelve(guest);
    this.orbs.count = this.sliverMesh.count = 0;
  }

  /** Forget everything on stage. */
  clear(): void {
    this.dismiss();
    for (const id of [...this.actors.keys()]) this.retire(id);
    this.slivers.length = this.flashes.length = 0;
    this.plain.flush();
    this.lively?.flush();
  }

  /** A line of light that fades after the moment has passed. */
  flash(from: THREE.Vector3, to: THREE.Vector3, hex: number, strength: number, width: number, life: number): void {
    this.flashes.push({ from: from.clone(), to: to.clone(), color: hdr(hex, strength), width, left: life, life });
  }

  /** Treasure bursts out and flies to the ship. */
  scatter(at: THREE.Vector3, count: number, drift: THREE.Vector3): void {
    for (let i = 0; i < count && this.slivers.length < MAX_SLIVERS - 160; i++) {
      this.slivers.push({ at: at.clone(), velocity: onSphere(new THREE.Vector3(), rand(14, 46)).addScaledVector(drift, 0.4), age: -rand(0, 0.25), spin: rand(0, 6), silver: Math.random() < 0.4 });
    }
  }

  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly s = new THREE.Vector3();
  private readonly v = new THREE.Vector3();
  private readonly c = new THREE.Color();

  update(w: World, dt: number): void {
    this.showBodies(w, dt);
    this.showShots(w);
    this.showBeams(w);
    this.showSlivers(w, dt);
  }

  private showBodies(w: World, dt: number): void {
    const alive = new Set<number>();
    this.smoke += dt;
    const puff = this.smoke > 0.035;
    if (puff) this.smoke = 0;
    let shards = 0;
    for (const b of w.bodies) {
      if (b.hp <= 0) continue;
      if (b.kind.name === 'rock') {
        (b.kind.burst && this.lively ? this.lively : this.plain).add(b, w.time);
        continue;
      }
      if (b.kind.name === 'shard') {
        shards = this.addSliver(shards, b.at, w.time * 1.2 + b.id, 3.4, b.id % 3 === 0);
        continue;
      }
      alive.add(b.id);
      const key = lookOf(b, w);
      let actor = this.actors.get(b.id);
      if (actor && actor.key !== key) {
        this.retire(b.id);
        actor = undefined;
      }
      if (!actor) {
        actor = this.take(key);
        this.actors.set(b.id, actor);
        this.root.add(actor.model.root);
      }
      const { root } = actor.model;
      root.position.copy(b.at);
      root.quaternion.copy(b.facing);
      if (b.warded) this.fx.lines.segment(this.v.copy(b.at).addScaledVector(w.ship.up, b.radius * 1.3), this.s.copy(b.at).addScaledVector(w.ship.up, -b.radius * 1.3), b.radius * 1.2, WARDED);
      // Winding up is a warning, so it shows at once. Letting go is eased, or jaws would snap shut in a single frame.
      actor.charge = Math.max(b.charge, approach(actor.charge, 0, 0.12, dt));
      actor.pose(w.time + b.id * 1.7, actor.charge);
      // A mite whites out when hit. A boss fills the view and is hit ten times a second, so it only brightens.
      actor.model.flash(b.flash * Math.min(1, 6 / b.radius) * (settings.flashes ? 1 : 0.4));
      if (puff && b.kind.speed !== 0) this.exhaust(b, actor.model);
    }
    for (const id of this.actors.keys()) if (!alive.has(id)) this.retire(id);
    this.plain.flush();
    this.lively?.flush();
    this.shardCount = shards;
  }
  private shardCount = 0;

  private exhaust(b: Body, model: Model): void {
    const missile = b.kind.name === 'missile';
    if (!missile && b.velocity.lengthSq() < 900) return;
    const hex = b.side === 'us' ? TEAL : EMBER;
    const drift = this.s.copy(b.velocity).multiplyScalar(missile ? 0.1 : 0.55);
    for (const engine of model.engines) this.fx.trail(this.v.copy(engine).applyQuaternion(b.facing).add(b.at), drift, hex, missile ? 2.2 : b.radius * 0.24);
  }

  private showShots(w: World): void {
    let n = 0;
    for (const s of w.shots) {
      const look = SHOT[s.cause];
      if (s.side === 'us' && look) {
        // Slim at the muzzle, full size once it is clear of the cockpit.
        const slim = clamp(s.at.distanceTo(w.ship.body.at) / 45, 0.22, 1);
        this.fx.lines.segment(s.at, this.v.copy(s.at).addScaledVector(s.velocity, -Math.min(look.trail, s.age)), look.width * slim, look.color, 1, 0.1);
        continue;
      }
      if (n >= MAX_ORBS) continue;
      const orb = s.radius > 2;
      const pulse = orb ? 1 + Math.sin(w.time * 14 + n) * 0.08 : 1;
      this.q.setFromUnitVectors(AHEAD, this.v.copy(s.velocity).normalize());
      this.orbs.setMatrixAt(n, this.m.compose(s.at, this.q, this.s.set(s.radius * 0.72 * pulse, s.radius * 0.72 * pulse, s.radius * (orb ? 0.72 : 2.6))));
      this.orbs.setColorAt(n, orb ? ORB : BOLT);
      n++;
    }
    this.orbs.count = n;
    this.orbs.instanceMatrix.needsUpdate = true;
    this.orbs.instanceColor!.needsUpdate = true;
  }

  private showBeams(w: World): void {
    const { lines } = this.fx;
    for (const beam of w.beams) {
      if (beam.look === 'arc') this.lightning(beam, w);
      else if (beam.look === 'tether') this.tether(beam, w.time);
      else {
        const look = LINE[beam.look];
        const to = beam.look === 'aim' || beam.look === 'snipe' ? this.besideEye(beam, w) : beam.to;
        const flicker = beam.look === 'aim' ? 0.7 + 0.3 * Math.sin(w.time * 40) : 1;
        lines.segment(beam.from, to, Math.max(beam.radius, look.width) * (beam.look === 'fence' ? 1.5 : 1), this.c.copy(look.color).multiplyScalar(flicker));
        if (look.core.r + look.core.g > 0) lines.segment(beam.from, to, look.width * 0.4, look.core);
      }
    }
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i]!;
      const k = f.left / f.life;
      lines.segment(f.from, f.to, f.width * (0.3 + 0.7 * k), this.c.copy(f.color).multiplyScalar(k * k));
    }
  }

  /** A line straight at your eye is a dot. Where one passes that close, it is drawn a little low and to the right. */
  besideEye({ from, to }: Beam, w: World): THREE.Vector3 {
    const { ship } = w;
    const miss = closest(ship.body.at, from, to, this.v).distanceTo(ship.body.at);
    const shift = (1 - clamp((miss - 3) / 7, 0, 1)) * (from.distanceTo(to) / Math.max(20, from.distanceTo(ship.body.at)));
    return this.s.copy(to).addScaledVector(ship.up, -3 * shift).addScaledVector(ship.right, 2.2 * shift);
  }

  /** Fading lines run on wall time, so they read the same in slow motion. */
  fade(real: number): void {
    for (let i = this.flashes.length - 1; i >= 0; i--) if ((this.flashes[i]!.left -= real) <= 0) this.flashes.splice(i, 1);
  }

  /**
   * A path that keeps splitting, each piece straying in proportion to its length. That is what makes it lightning
   * and not a zigzag. `split` below a half puts more of the detail at the start.
   */
  private jagged(from: THREE.Vector3, to: THREE.Vector3, stray: number, split = 0.5): THREE.Vector3[] {
    let path = [from, to];
    while (path.length < 33) {
      const last = path;
      path = last.flatMap((p, i) => {
        const before = last[i - 1];
        return before ? [new THREE.Vector3().lerpVectors(before, p, split).add(onSphere(this.v, before.distanceTo(p) * stray * Math.random())), p] : [p];
      });
    }
    return path;
  }

  private lightning({ from, to }: Beam, w: World): void {
    const { lines } = this.fx;
    // What starts at your own gun starts beside your head, where a metre is half the screen.
    const near = from.distanceToSquared(w.ship.body.at) < 50;
    const [split, width] = near ? [0.3, 0.1] : [0.5, 0.26];
    const bolt = this.jagged(from, to, 0.13, split);
    lines.line(bolt, width, ARC);
    lines.line(this.jagged(from, to, 0.18, split), width / 2, ARC_WARM);
    // One fork that reaches for nothing and fades.
    const root = bolt[8 + Math.floor(Math.random() * 16)]!;
    const tip = onSphere(new THREE.Vector3(), from.distanceTo(to) * 0.22).add(root);
    lines.line(this.jagged(root, tip, 0.2), 0.13, ARC, 0.9, 0);
  }

  private tether({ from, to }: Beam, time: number): void {
    const path = Array.from({ length: 13 }, (_, i) => {
      const t = i / 12;
      const p = new THREE.Vector3().lerpVectors(from, to, t);
      const swell = Math.sin(t * Math.PI) * Math.min(0.9, from.distanceTo(to) * 0.02);
      p.x += Math.sin(t * 11 - time * 16) * swell;
      p.y += Math.cos(t * 9 - time * 13) * swell;
      return p;
    });
    this.fx.lines.line(path, 0.35, TETHER);
  }

  private addSliver(n: number, at: THREE.Vector3, angle: number, size: number, silver: boolean): number {
    if (n >= MAX_SLIVERS) return n;
    this.q.setFromAxisAngle(this.v.set(0.4, 0.8, 0.45).normalize(), angle * 3);
    this.sliverMesh.setMatrixAt(n, this.m.compose(at, this.q, this.s.setScalar(size)));
    this.sliverMesh.setColorAt(n, silver ? SILVERY : GOLDEN);
    return n + 1;
  }

  private showSlivers(w: World, dt: number): void {
    let n = this.shardCount;
    const ship = w.ship.body;
    for (let i = this.slivers.length - 1; i >= 0; i--) {
      const s = this.slivers[i]!;
      s.age += dt;
      if (s.age > 0.35) {
        const pull = Math.min(1, (s.age - 0.35) * 1.4);
        this.v.subVectors(ship.at, s.at);
        const d = this.v.length();
        s.velocity.lerp(this.v.setLength(130 + pull * 420), 1 - Math.exp(-dt * 6 * pull));
        if (d < 9) {
          this.slivers.splice(i, 1);
          this.onSliver();
          continue;
        }
      } else s.velocity.multiplyScalar(Math.exp(-dt * 1.6));
      s.at.addScaledVector(s.velocity, dt);
      n = this.addSliver(n, s.at, s.spin + s.age * 3, 1.5, s.silver);
    }
    this.sliverMesh.count = n;
    this.sliverMesh.instanceMatrix.needsUpdate = true;
    this.sliverMesh.instanceColor!.needsUpdate = true;
  }
}
/** White-hot inside, its own colour at the rim, so enemy fire stands out even against an ember sky. */
function hotShot(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vRim;
      void main() {
        mat3 m = mat3(modelViewMatrix * instanceMatrix);
        // Undo the stretch of a bolt so its core runs down the middle.
        vec3 size2 = vec3(dot(m[0], m[0]), dot(m[1], m[1]), dot(m[2], m[2]));
        vNormal = m * (normal / size2);
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        vView = -mv.xyz;
        vRim = instanceColor;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vNormal;
      varying vec3 vView;
      varying vec3 vRim;
      void main() {
        float f = max(dot(normalize(vNormal), normalize(vView)), 0.0);
        gl_FragColor = vec4(mix(vRim, vec3(3.0, 2.5, 2.0), smoothstep(0.74, 0.97, f)), 1.0);
      }`,
  });
}

const AHEAD = new THREE.Vector3(0, 0, 1);
const ORB = hdr(0xff3c1e, 2.6);
const BOLT = hdr(EMBER, 3.2);
const WARDED = hdr(GOLD, 0.22);
const GOLDEN = new THREE.Color(1.5, 1.05, 0.35);
const SILVERY = new THREE.Color(1.1, 1.2, 1.3);
