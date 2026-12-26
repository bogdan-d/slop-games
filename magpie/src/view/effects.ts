import * as THREE from 'three';
import { BLUE, BONE, EMBER, GOLD, hdr, TEAL, VIOLET } from '../art/palette.ts';
import { buildProp, type Prop } from '../art/props.ts';
import type { RockKind } from '../art/rocks.ts';
import type { Sfx, Sound } from '../audio/sound.ts';
import { clamp, onSphere, rand } from '../core/math.ts';
import { settings } from '../core/settings.ts';
import type { Stage } from '../core/stage.ts';
import type { Fx } from '../fx/fx.ts';
import type { Puff } from '../fx/particles.ts';
import type { Blast, Body, Cause, Event, Shot } from '../play/types.ts';
import type { World } from '../play/world.ts';
import type { Pilot } from './pilot.ts';
import { RUBBLE } from './rocks.ts';
import type { Theatre } from './theatre.ts';

const TINT: Partial<Record<Cause, number>> = { pulse: TEAL, scatter: BLUE, arc: VIOLET, rail: BONE, swarm: TEAL, toss: GOLD, mirror: BONE, wing: TEAL, hole: VIOLET };
/** Treasure chimes climb a pentatonic scale while it keeps coming. */
const SCALE = [1, 9 / 8, 5 / 4, 3 / 2, 5 / 3, 2, 9 / 4, 5 / 2, 3, 10 / 3, 4];
const STILL = new THREE.Vector3();

/** Gives every event its light, sound and shake. */
export class Effects {
  /** Seconds of near-frozen time still owed to a heavy hit. */
  stall = 0;

  private readonly stage: Stage;
  private readonly fx: Fx;
  private readonly sound: Sound;
  private readonly theatre: Theatre;
  private readonly pilot: Pilot;
  private rock: RockKind = 'stone';
  private readonly hole: Prop = buildProp('pearl');
  private readonly passed = new WeakSet<Shot>();
  private hurt = 0;
  /** 0 to 1: how white the screen is. Fades by itself. */
  flash = 0;
  private ripple = 1;
  private readonly rippleAt = new THREE.Vector3();
  private streak = 0;
  private sinceChime = 0;
  private arcing = 0;
  /** What the ears were last told about the ship. */
  private heard = { slow: false, boosting: false, times: 1 };
  private readonly v = new THREE.Vector3();
  private readonly o = new THREE.Vector3();

  constructor(stage: Stage, fx: Fx, sound: Sound, theatre: Theatre, pilot: Pilot) {
    this.stage = stage;
    this.fx = fx;
    this.sound = sound;
    this.theatre = theatre;
    this.pilot = pilot;
    this.hole.root.visible = false;
    theatre.root.add(this.hole.root);
    theatre.onSliver = () => this.chime();
  }

  setRock(kind: RockKind): void {
    this.rock = kind;
  }

  /** A sound with a place: quieter with distance, panned to its side. `reach` is how far it carries; close by, nothing is louder than it was made. */
  private at(name: Sfx, place: THREE.Vector3, reach = 1, rate = 1): void {
    const { camera } = this.stage;
    const to = this.o.subVectors(place, camera.position);
    const d = to.length();
    const loud = Math.min(1, reach / (1 + (d / 130) ** 2));
    if (loud < 0.02) return;
    const pan = d < 1 ? 0 : clamp(to.divideScalar(d).applyQuaternion(this.turn.copy(camera.quaternion).invert()).x, -1, 1) * 0.75;
    this.sound.play(name, { gain: loud, pan, rate });
  }
  private readonly turn = new THREE.Quaternion();

  private chime(): void {
    this.streak = this.sinceChime < 0.7 ? Math.min(this.streak + 1, SCALE.length * 2 - 1) : 0;
    this.sinceChime = 0;
    this.sound.play('shard', { gain: 0.8, rate: SCALE[Math.floor(this.streak / 2)]!, pan: rand(-0.2, 0.2) });
  }

  play(w: World): void {
    for (const e of w.events) this.react(e, w);
  }

  private react(e: Event, w: World): void {
    const { fx, sound, v } = this;
    switch (e.type) {
      case 'fire': {
        const kick = [0.45, 1, 0.25, 1][e.gun]!;
        this.pilot.cockpit.fire(e.side, kick);
        if (e.gun === 2) return void (this.arcing = 0.12);
        for (const side of e.side === 2 ? ([0, 1] as const) : [e.side as 0 | 1]) {
          this.pilot.muzzle(side, v);
          fx.particles.emit(v, w.ship.body.velocity, MUZZLE[e.gun]!, rand(0.8, 1.2));
        }
        if (e.gun === 0) return sound.play('pulse', { rate: rand(0.97, 1.03), pan: e.side ? 0.18 : -0.18 });
        if (e.gun === 1) {
          fx.jolt(0.16);
          return sound.play('scatter');
        }
        fx.jolt(0.3);
        return sound.play('rail');
      }
      case 'hit': {
        const foe = e.body.side === 'them';
        const out = v.subVectors(e.at, e.body.at).normalize();
        const hex = TINT[e.cause] ?? EMBER;
        if (e.cause !== 'arc' || Math.random() < 0.25) fx.impact(e.at, out, hex, clamp(e.amount / 25, 0.4, 3));
        if (foe) sound.play('hit', { gain: e.cause === 'arc' ? 0.4 : 1, rate: rand(0.96, 1.05) });
        else if (e.body.kind.name === 'rock') this.at('rockHit', e.at, 0.5, rand(0.85, 1.15));
        return;
      }
      case 'ward':
        fx.sparks(e.at, 7, 42, GOLD);
        return this.at('shielded', e.at, 0.8);
      case 'die':
        return this.death(e.body, e.cause, w);
      case 'blast':
        return this.blast(e.at, e.blast, e.side === 'us', e.ended);
      case 'rail':
        // The whine after each shot peaks 0.7 s in. Stretched, it peaks as the rail is ready again.
        sound.play('railCharge', { rate: (0.7 * w.ship.stats.haste) / w.ship.stats.railCharge });
        this.theatre.flash(this.pilot.muzzle(0, v), e.to, VIOLET, 7, 1.6, 0.42);
        this.theatre.flash(this.pilot.muzzle(1, v), e.to, TEAL, 7, 0.8, 0.6);
        for (let d = 12; d < Math.min(420, e.from.distanceTo(e.to)); d += 9) {
          const a = d * 0.35;
          v.lerpVectors(e.from, e.to, d / e.from.distanceTo(e.to));
          this.o.copy(w.ship.right).multiplyScalar(Math.cos(a)).addScaledVector(w.ship.up, Math.sin(a));
          fx.particles.emit(v.addScaledVector(this.o, 1.4), this.o.multiplyScalar(5), CORKSCREW);
        }
        return;
      case 'hurt':
        this.hurt = Math.max(this.hurt, e.feather ? 1 : clamp(e.amount / 30, 0.18, 0.7));
        if (e.amount < 4) return;
        fx.jolt(e.feather ? 0.75 : clamp(e.amount / 45, 0.14, 0.5));
        if (e.feather) {
          this.stall = Math.max(this.stall, 0.09);
          // Our own feathers, lost.
          for (let i = 0; i < 14; i++) fx.particles.emit(v.copy(w.ship.body.at).addScaledVector(w.ship.forward, 9), onSphere(this.o, rand(8, 26)).add(w.ship.body.velocity), i % 2 ? SHED_DARK : SHED_LIGHT);
        }
        return sound.play(e.feather ? 'hurtHull' : 'hurtShield', { gain: e.feather ? 1 : clamp(e.amount / 20, 0.35, 0.9) });
      case 'bump':
        fx.sparks(e.at, 18, 46, GOLD);
        fx.jolt(clamp(e.speed / 300, 0.15, 0.6));
        return sound.play('bump', { gain: clamp(e.speed / 180, 0.35, 1) });
      case 'mirrored':
        fx.sparks(e.at, 8, 60, BONE);
        return this.at('shielded', e.at, 0.8, 1.3);
      case 'take':
        return this.taken(e.body, w);
      case 'boon':
        return;
      case 'grab':
        fx.jolt(0.1);
        return e.body.side === 'us' ? sound.play('talonGrab') : this.at('talonGrab', e.body.at, 1, 0.8);
      case 'throw':
        if (e.body.side !== 'us') return this.at('talonThrow', e.body.at, 1.2, 0.8);
        fx.jolt(0.34);
        fx.particles.emit(e.body.at, STILL, RING_US, e.body.radius);
        return sound.play('talonThrow');
      case 'arrive':
        this.theatre.flash(v.copy(e.body.velocity).normalize().multiplyScalar(-420).add(e.body.at), e.body.at, EMBER, 4, e.body.radius * 0.4, 0.5);
        fx.particles.emit(e.body.at, STILL, ARRIVAL, e.body.radius);
        return this.at('foeArrive', e.body.at, 1.6, rand(0.9, 1.1));
      case 'shot':
        switch (e.what) {
          case 'bolt': return this.at(e.body.side === 'us' ? 'pulse' : 'foeBolt', e.body.at, e.body.side === 'us' ? 0.25 : 1.4, rand(0.95, 1.05));
          case 'orb': return this.at('foeOrb', e.body.at, 1.8);
          case 'missile':
            sound.play('alarm');
            return this.at('missile', e.body.at, 1.6, 0.8);
          // 1.4 s of sound over the 1.6 s it takes to aim.
          case 'aim': return this.at('foeAim', e.body.at, 6, 0.875);
          case 'arm': return this.at('mineArm', e.body.at, 1.1);
          case 'snipe': {
            const beam = w.beams.find((b) => b.look === 'snipe' && b.from.distanceToSquared(e.body.at) < 1);
            if (beam) this.theatre.flash(beam.from, this.theatre.besideEye(beam, w), EMBER, 9, 2.6, 0.35);
            return this.at('foeSnipe', e.body.at, 5);
          }
        }
        return;
      case 'say':
        return;
      case 'cue':
        return this.cue(e, w);
    }
  }

  private cue(e: Extract<Event, { type: 'cue' }>, w: World): void {
    const { fx, sound } = this;
    switch (e.name) {
      case 'kick':
        if (e.at) return this.at('blink', e.at, 1.2, 0.85);
        fx.jolt(0.12);
        return sound.play('blink');
      case 'lock': return sound.play('lockOn', { rate: 1 + (e.n ?? 0) * 0.06 });
      case 'launch': return sound.play('missile');
      case 'shriek': return sound.play('shriek');
      case 'hole': return sound.play('singularity');
      case 'denied': return sound.play('denied');
      case 'ready': return sound.play('ready');
      case 'shieldDown': return sound.play('shieldDown');
      case 'shieldBack': return sound.play('shieldBack');
      case 'goal': return sound.play('waveClear');
      case 'roar':
        fx.jolt(0.35);
        return this.at('bossRoar', e.at ?? w.ship.body.at, 3);
      case 'scrape':
        fx.sparks(e.at!, 2, 60, TEAL, w.ship.body.velocity);
        return;
      case 'pane':
        this.stall = Math.max(this.stall, 0.03);
        fx.shatter(e.at!, 26, GLASS, w.ship.body.velocity);
        fx.sparks(e.at!, 40, 90, GOLD, w.ship.body.velocity);
        return sound.play('crystalBreak');
    }
  }

  private death(b: Body, cause: Cause, w: World): void {
    const { fx } = this;
    const { name } = b.kind;
    if (name === 'rock') {
      const lively = !!b.kind.burst;
      const plain = this.rock === 'crystal' ? 'stone' : this.rock === 'magma' ? 'obsidian' : this.rock;
      fx.shatter(b.at, b.radius, RUBBLE[lively ? this.rock : plain], b.velocity);
      this.at(lively && this.rock === 'crystal' ? 'crystalBreak' : 'rockBreak', b.at, 0.5 + b.radius * 0.05, clamp(1.4 - b.radius * 0.03, 0.6, 1.3));
      return;
    }
    if (b.kind.take || name === 'fledgling' || name === 'pearl') return;
    const big = b.radius >= 9;
    const boss = name === 'egg' || name === 'mask' || name === 'self';
    fx.explode(b.at, b.radius * (boss ? 1.5 : 1.35), cause === 'hole' ? VIOLET : EMBER, b.velocity);
    const shell = name === 'egg' || name === 'serpent';
    fx.shatter(b.at, b.radius * 0.8, shell ? RUBBLE.shell : IRON, b.velocity, shell ? 0 : 1);
    if (b.side === 'them') this.theatre.scatter(b.at, clamp((b.kind.score ?? 0) / 28, 2, 46), b.velocity);
    const close = 1 / (1 + b.at.distanceTo(w.ship.body.at) / 120);
    fx.jolt(clamp(b.radius * 0.05 * close, 0, 0.5) + (boss ? 0.6 : 0));
    this.stall = Math.max(this.stall, boss ? 0.22 : big ? 0.07 : b.radius > 5 ? 0.028 : 0);
    if (boss) this.flash = 0.7;
    this.at(boss ? 'boomBoss' : big ? 'boomLarge' : b.radius > 4 ? 'boomMedium' : 'boomSmall', b.at, boss ? 4 : big ? 2 : 1.4, rand(0.92, 1.08));
  }

  private blast(at: THREE.Vector3, blast: Blast, ours: boolean, ended: boolean): void {
    const { fx } = this;
    if (blast.cause === 'shriek') {
      this.ripple = 0;
      this.rippleAt.copy(at);
      fx.particles.emit(at, STILL, SHRIEK_RING, blast.radius);
      fx.flare(at, TEAL, 9000);
      return fx.jolt(0.4);
    }
    if (blast.cause === 'hole') {
      if (!ended) return this.at('singularity', at, 2);
      fx.explode(at, 42, VIOLET);
      fx.explode(at, 26, TEAL);
      fx.jolt(0.9);
      this.ripple = 0;
      this.rippleAt.copy(at);
      this.stall = Math.max(this.stall, 0.12);
      this.flash = Math.max(this.flash, 0.35);
      return this.at('collapse', at, 4);
    }
    // A body that bursts has already been given its explosion.
    if (blast.cause === 'foe') return;
    const hex = blast.cause === 'toss' ? GOLD : blast.cause === 'swarm' ? (ours ? TEAL : EMBER) : blast.cause === 'chain' && this.rock === 'crystal' ? 0xff5fae : EMBER;
    fx.explode(at, blast.radius * (blast.cause === 'toss' ? 0.5 : 0.36), hex);
    this.at(blast.radius > 60 ? 'boomLarge' : blast.radius > 25 ? 'boomMedium' : 'boomSmall', at, 1.6, rand(0.9, 1.1));
    if (blast.cause === 'toss') this.stall = Math.max(this.stall, 0.05);
    fx.jolt(0.25 / (1 + at.distanceTo(this.stage.camera.position) / 60));
  }

  private taken(b: Body, w: World): void {
    const { fx, sound } = this;
    switch (b.kind.name) {
      case 'shard': return this.chime();
      case 'relic':
        for (let i = 0; i < 16; i++) fx.glint(this.v.copy(b.at).add(onSphere(this.o, rand(2, 16))), rand(3, 9));
        this.theatre.scatter(b.at, 40, STILL);
        return sound.play('relic');
      case 'ring':
        for (let i = 0; i < 20; i++) {
          const a = (i / 20) * Math.PI * 2;
          this.o.set(Math.cos(a), Math.sin(a), 0).applyQuaternion(b.facing);
          fx.particles.emit(this.v.copy(b.at).addScaledVector(this.o, 24), this.o.multiplyScalar(40), RING_SPARK);
        }
        return sound.play('ringPass', { rate: SCALE[Math.min(SCALE.length - 1, w.marks.length - w.marksLeft() - 1)] ?? 1 });
      case 'gate':
        this.flash = 1;
        return sound.play('upgrade');
      default:
        for (let i = 0; i < 8; i++) fx.glint(this.v.copy(w.ship.body.at).addScaledVector(w.ship.forward, 14).add(onSphere(this.o, 7)), rand(1, 3));
        this.flash = Math.max(this.flash, 0.08);
        return sound.play('powerup');
    }
  }

  /** Everything that depends on the state of the world rather than on a single event. */
  update(w: World, dt: number, real: number): void {
    const { fx, stage, sound } = this;
    this.stall = Math.max(0, this.stall - real);
    this.sinceChime += real;
    this.arcing = Math.max(0, this.arcing - real);
    this.hurt = Math.max(0, this.hurt - real * 2.4);
    this.flash = Math.max(0, this.flash - real * 2.6);
    const desperate = w.ship.shield <= 0 && w.ship.body.hp > 0;
    stage.fx.hurt.value = Math.max(this.hurt, desperate ? 0.22 + 0.1 * Math.sin(w.time * 6) : 0);
    stage.fx.flash.value = settings.flashes ? this.flash * this.flash * 0.5 : 0;
    stage.fx.hush.value += ((w.ship.slow ? 1 : 0) - stage.fx.hush.value) * (1 - Math.exp(-real / 0.07));
    sound.hush = stage.fx.hush.value;

    // An open black hole bends the view around itself.
    const live = w.blasts.find((b) => b.blast.lasts > 0);
    const pearl = this.hole.root;
    pearl.visible = !!live;
    const { lens, ripple } = stage.fx;
    lens.value.w = 0;
    if (live) {
      const grown = Math.min(1, (live.blast.lasts - live.left) * 3) * Math.min(1, live.left * 5);
      pearl.position.copy(live.at);
      pearl.quaternion.copy(stage.camera.quaternion);
      pearl.scale.setScalar(4.6 * grown + 0.01);
      this.hole.pose(w.time * 3);
      // The lens covers the finished picture, so it must be gone before the hole sinks behind the dash.
      const size = ((7.4 * grown) / live.at.distanceTo(stage.camera.position)) * (stage.camera.projectionMatrix.elements[5]! / 2);
      if (stage.project(live.at, this.v)) lens.value.set(this.v.x, this.v.y, Math.min(0.17, size), clamp((this.v.y - 0.2) / 0.12, 0, 1));
      for (let i = 0; i < 5; i++) {
        onSphere(this.o, rand(50, live.blast.radius * 0.8));
        fx.particles.emit(this.v.copy(live.at).add(this.o), this.o.multiplyScalar(-1.5), INFALL);
      }
      fx.jolt(real * 1.9);
    }
    ripple.value.w = 0;
    if (this.ripple < 1) {
      this.ripple += real * 1.9;
      if (stage.project(this.rippleAt, this.v)) ripple.value.set(this.v.x, this.v.y, this.ripple * 1.1, 0.045 * (1 - this.ripple) * settings.motion);
      else ripple.value.set(0.5, 0.5, this.ripple * 1.1, 0.045 * (1 - this.ripple) * settings.motion);
    }

    const burning = !!w.flare && w.flare.left <= 0;
    if (w.flare) {
      if (!burning) fx.jolt(real * 1.8 * (1 - w.flare.left / 5));
      else {
        // The storm streams past from the sun. Behind a rock you watch it go by.
        for (let i = 0; i < 26; i++) {
          this.v.copy(stage.camera.position).addScaledVector(w.sun, rand(40, 260)).add(onSphere(this.o, rand(10, 170)));
          fx.particles.emit(this.v, this.o.copy(w.sun).multiplyScalar(-rand(500, 900)), i % 3 ? STORM : STORM_HOT);
        }
        fx.jolt(real * (w.flare.covered ? 2 : 4.5));
        stage.fx.flash.value = Math.max(stage.fx.flash.value, settings.flashes ? (w.flare.covered ? 0.03 : 0.1) : 0);
      }
    }

    for (const s of w.shots) {
      if (s.side !== 'them' || this.passed.has(s) || s.at.distanceToSquared(w.ship.body.at) > 170) continue;
      this.passed.add(s);
      this.at('whoosh', s.at, 0.8, rand(0.9, 1.2));
    }
    this.changes(w);
    const speed = w.ship.body.velocity.length();
    sound.loop('engine', 0.25 + Math.min(0.75, speed / 260), 0.8 + speed / 260);
    sound.loop('arc', this.arcing > 0 ? 0.8 : 0);
    sound.loop('talon', w.ship.held ? 0.5 : 0);
    sound.loop('danger', desperate ? 0.7 : 0);
    const fence = w.beams.reduce((near, b) => (b.look === 'fence' ? Math.min(near, gapTo(b.from, b.to, w.ship.body.at, this.v)) : near), Infinity);
    sound.loop('beam', burning ? 1 : fence < 120 ? 0.8 * (1 - fence / 120) : 0, burning ? 0.6 : 1);
    this.theatre.fade(real);
    fx.update(dt, real);
  }

  /** Slow motion, boost and the multiplier are states, not events. They sound when they change. */
  private changes(w: World): void {
    const { sound, heard } = this;
    const now = { slow: w.ship.slow, boosting: w.ship.boosting, times: Math.floor(w.times) };
    if (now.slow !== heard.slow) sound.play(now.slow ? 'hushIn' : 'hushOut');
    if (now.boosting && !heard.boosting) sound.play('boost');
    if (now.times > heard.times) sound.play('chainUp', { rate: SCALE[now.times - 1]! });
    if (now.times < heard.times) sound.play('chainLost');
    this.heard = now;
  }

  /** Nothing hums, bends or bleeds once the flying stops. */
  clear(): void {
    this.hole.root.visible = false;
    this.stall = this.hurt = this.flash = this.arcing = 0;
    this.ripple = 1;
    this.heard = { slow: false, boosting: false, times: 1 };
    const { hurt, rush, hush, lens, ripple } = this.stage.fx;
    hurt.value = rush.value = hush.value = lens.value.w = ripple.value.w = 0;
    this.sound.hush = 0;
    for (const name of ['engine', 'arc', 'talon', 'danger', 'beam'] as const) this.sound.loop(name, 0);
  }
}

function gapTo(a: THREE.Vector3, b: THREE.Vector3, p: THREE.Vector3, out: THREE.Vector3): number {
  out.subVectors(b, a);
  const t = clamp((p.x - a.x) * out.x + (p.y - a.y) * out.y + (p.z - a.z) * out.z, 0, out.lengthSq()) / (out.lengthSq() || 1);
  return out.multiplyScalar(t).add(a).distanceTo(p);
}

const IRON = new THREE.Color(0x3a302c);
const GLASS = new THREE.Color(0xf4e6b8);
/** By gun. Small, because the muzzles are a metre from your eyes. */
const MUZZLE: Partial<Record<number, Puff>> = {
  0: { kind: 'glow', color: hdr(TEAL, 5), life: 0.06, size: 0.1, end: 0.03 },
  1: { kind: 'glow', color: hdr(BLUE, 6), life: 0.1, size: 0.24, end: 0.07 },
  3: { kind: 'glow', color: hdr(VIOLET, 7), life: 0.16, size: 0.28, end: 0.05 },
};
const CORKSCREW = { kind: 'glow', color: hdr(VIOLET, 3), life: 0.8, size: 0.9, end: 0.1 } as const;
const SHED_DARK = { kind: 'spark', color: hdr(VIOLET, 1.4), life: 1.2, size: 0.5, drag: 1.2, stretch: 0.12 } as const;
const SHED_LIGHT = { kind: 'spark', color: hdr(BONE, 1.6), life: 1.2, size: 0.5, drag: 1.2, stretch: 0.12 } as const;
const RING_US = { kind: 'ring', color: hdr(VIOLET, 2.2), life: 0.35, size: 1, end: 5 } as const;
const ARRIVAL = { kind: 'glow', color: hdr(EMBER, 4), life: 0.45, size: 5, end: 0.5 } as const;
const SHRIEK_RING = { kind: 'ring', color: hdr(TEAL, 3), life: 0.55, size: 0.05, end: 2 } as const;
const INFALL = { kind: 'spark', color: hdr(VIOLET, 4), life: 0.55, size: 0.6, stretch: 0.16 } as const;
const STORM = { kind: 'spark', color: hdr(EMBER, 4), life: 0.6, size: 0.9, stretch: 0.05 } as const;
const STORM_HOT = { kind: 'spark', color: hdr(GOLD, 5), life: 0.6, size: 0.5, stretch: 0.07 } as const;
const RING_SPARK = { kind: 'spark', color: hdr(GOLD, 5), life: 0.7, size: 0.4, drag: 2, stretch: 0.1 } as const;
