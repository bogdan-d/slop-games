import * as THREE from 'three';
import { buildCockpit } from './art/cockpit.ts';
import { buildMagpie } from './art/magpie.ts';
import { makeSky, type Sky, type SkyId } from './art/sky.ts';
import { Sound } from './audio/sound.ts';
import { approach, clamp, smooth } from './core/math.ts';
import { Input } from './core/input.ts';
import { fileScore, reach, type Run, savedRun, saveRun, settings } from './core/settings.ts';
import { Stage } from './core/stage.ts';
import { Fx } from './fx/fx.ts';
import { UPGRADES } from './play/boons.ts';
import { BOSSES } from './play/bosses.ts';
import { build, leaveBy, SECTORS } from './play/sectors.ts';
import type { Blame } from './play/types.ts';
import { enterWarp, warpProgress } from './play/warp.ts';
import { World } from './play/world.ts';
import { Coach } from './ui/coach.ts';
import { Hud } from './ui/hud.ts';
import { Screens } from './ui/screens.ts';
import { Effects } from './view/effects.ts';
import { Pilot } from './view/pilot.ts';
import { Dust, Wall } from './view/space.ts';
import { BOSS_CAST, CAST, Theatre } from './view/theatre.ts';
import { WarpView } from './view/warp.ts';

/** Far scenery sinks into the haze. Foes and treasure do not, so what matters always stands out. */
const HAZE = 0.0013;

const fresh = (sector: number): Run => ({ id: Date.now(), sector, goal: 0, score: 0, boons: [], hole: 0, weapon: 0 });

/** What got you, and what to do about it next time. */
const FALLS: Partial<Record<Blame, string>> = {
  mite: 'Rammed by a mite. Shoot swarms before they reach you.',
  shrike: 'Cut down by a shrike. Dodge sideways when it glows.',
  beater: 'Hit by a beater. Its missiles can be grabbed and thrown back.',
  missile: 'Hit by a missile. Grab it with the Talon and throw it back.',
  fowler: 'Shot by a fowler. When its line stops moving, dodge or get behind a rock.',
  turret: 'Shot by a turret. It cannot follow you, so throw a rock from cover.',
  snare: 'Caught by a snare. Shoot mines, or grab them, before you get close.',
  lantern: 'Burned by a turning light. Slow time to slip through.',
  flare: 'Burned by the flare. Put a rock between you and the sun.',
  rock: 'Flown into a rock. Only boosting into things hurts.',
  chain: 'Caught in a chain reaction. Set those rocks off from further away.',
  egg: 'Hit from the egg. Keep moving and shoot from further away.',
  serpent: 'Bitten by the hatchling. When it roars, dodge sideways.',
  mask: 'Burned by the devil. His lines show themselves before they burn.',
  self: 'Beaten by his own self. Throw things: he cannot dodge what he does not see.',
};

type Script = Generator<void, void, void>;

export class Game {
  private readonly stage: Stage;
  private readonly input: Input;
  private readonly sound = new Sound();
  private readonly fx = new Fx();
  private readonly theatre = new Theatre(this.fx);
  private readonly pilot: Pilot;
  private readonly effects: Effects;
  private readonly dust = new Dust();
  private readonly wall = new Wall();
  private readonly hud: Hud;
  private readonly screens: Screens;
  private coach = new Coach();
  private readonly suns = [new THREE.DirectionalLight(), new THREE.DirectionalLight()];
  private readonly skies = [new THREE.HemisphereLight(), new THREE.HemisphereLight()];
  private readonly ship = buildMagpie('thief');

  private sky: Sky | null = null;
  /** One fog for the whole game. Taking it away or adding it would make every surface compile again. */
  private readonly haze = new THREE.FogExp2(0, HAZE);
  private warpView: WarpView | null = null;
  private w = new World('normal');
  private run = fresh(0);
  private script: Script | null = null;
  /** In the pilot's seat, with the clock running. */
  private flying = false;
  private paused = false;
  /** Seconds since the last script wait began. */
  private real = 0;
  /** Speed of the whole show, 0 to 1. Eases in after a pause and out on a fall. */
  private pace = 1;
  private falling = false;
  /** The screen is covered while something heavy happens behind it. */
  private covered = false;
  private last = 0;
  /** The sector whose title has been shown. Trying again skips it. */
  private arrived = -1;
  /** Strokes of the bell still to come, and seconds to the next. */
  private tolls = 0;
  private untilToll = 0;
  private orbit = 0;
  private dive = 0;

  constructor(canvas: HTMLCanvasElement, ui: HTMLElement) {
    this.stage = new Stage(canvas);
    this.input = new Input(canvas);
    this.pilot = new Pilot(this.stage, buildCockpit());
    this.effects = new Effects(this.stage, this.fx, this.sound, this.theatre, this.pilot);
    this.hud = new Hud(ui, this.stage);
    this.screens = new Screens(ui, {
      fly: (sector) => void this.launch(fresh(sector)),
      carryOn: () => void this.launch(savedRun() ?? fresh(0)),
      resume: () => void this.resume(),
      again: () => void this.resume(true),
      leave: () => this.home(),
      device: (pad) => (this.input.pad = pad),
      changed: () => this.applySettings(),
      sound: (name) => this.sound.play(name),
    });
    this.input.onLeave = () => this.pause();
    // Browsers keep every page silent until the first click or key.
    for (const type of ['pointerdown', 'keydown'] as const) addEventListener(type, () => void this.sound.start(), { once: true });
    this.stage.world.add(this.suns[0]!, this.skies[0]!, this.theatre.root, this.fx.root, this.dust.mesh, this.wall.mesh, this.ship.root);
    this.stage.cockpit.add(this.suns[1]!, this.skies[1]!);
    this.stage.world.fog = this.haze;
    this.applySettings();
  }

  async start(): Promise<void> {
    this.screens.loading();
    // The title hangs in the sky you last reached.
    const { id } = SECTORS[(savedRun()?.sector ?? 0) % SECTORS.length]!;
    const [sky] = await Promise.all([this.paintSky(id), this.sound.prepare()]);
    this.useSky(sky, id);
    this.covered = true;
    this.stage.camera.updateMatrixWorld();
    this.theatre.parade(CAST, this.stage.camera);
    this.cover();
    this.stage.render();
    this.theatre.dismiss();
    this.covered = false;
    this.stage.fx.flash.value = this.stage.fx.dark.value = 0;
    this.home();
    this.stage.renderer.setAnimationLoop((now) => this.frame(now));
  }

  private applySettings(): void {
    this.sound.setVolume('music', settings.music);
    this.sound.setVolume('effects', settings.effects);
    if (this.stage.quality !== settings.quality) this.stage.setQuality(settings.quality);
    this.stage.camera.fov = settings.fov;
    // The hints may have been asked for again.
    this.coach = new Coach();
  }

  private paintSky(id: SkyId): Promise<Sky> {
    return makeSky(this.stage.renderer, id, settings.quality === 'low' ? 1024 : 2048);
  }

  private useSky(sky: Sky, id: SkyId): void {
    const { world, cockpit } = this.stage;
    this.skyId = id;
    this.sky?.root.removeFromParent();
    this.sky?.dispose();
    this.sky = sky;
    world.background = sky.background;
    world.environment = cockpit.environment = sky.environment;
    this.haze.color.copy(sky.haze);
    world.add(sky.root);
    for (const sun of this.suns) {
      sun.color.copy(sky.sunColor);
      sun.position.copy(sky.sunDirection);
    }
    for (const light of this.skies) {
      light.color.copy(sky.ambient.sky);
      light.groundColor.copy(sky.ambient.ground);
    }
  }

  // Menus.

  private home(): void {
    this.script = null;
    this.paused = this.covered = false;
    this.input.exit();
    this.sound.pause(false);
    this.sound.music('title');
    this.sound.intensity = 0;
    this.outside();
    this.screens.title(savedRun());
  }

  /** Out of the seat: your own ship, flying on behind a menu. */
  private outside(): void {
    this.flying = false;
    this.dive = 0;
    this.clearStage();
    this.ship.root.visible = true;
    this.stage.cockpit.visible = this.wall.mesh.visible = false;
    this.hud.show(false);
  }

  private async launch(run: Run): Promise<void> {
    void this.sound.start();
    if (!(await this.board())) return;
    this.run = run;
    this.coach = new Coach();
    this.arrived = -1;
    this.script = this.campaign(true);
  }

  /** Takes the controls, or asks for another click when the browser is not ready to give up the mouse. */
  private async board(): Promise<boolean> {
    this.screens.hold(true);
    const seated = await this.input.enter();
    if (seated) this.screens.hide();
    else this.screens.hold(false);
    return seated;
  }

  private pause(): void {
    if (!this.script || this.paused) return;
    this.paused = true;
    this.input.exit();
    this.sound.pause(true);
    this.screens.pause(this.w.goal?.text ?? '');
  }

  private async resume(again = false): Promise<void> {
    if (!(await this.board())) return;
    this.sound.pause(false);
    this.paused = false;
    this.pace = 0.05;
    if (again) this.retry();
  }

  /** Back to the last checkpoint. */
  private retry(): void {
    this.script = this.campaign(false);
  }

  // The show, top to bottom.

  private *campaign(fromTitle: boolean): Script {
    if (fromTitle) yield* this.climbIn();
    for (;;) {
      yield* this.sector();
      if (this.run.sector % SECTORS.length === 0) return yield* this.openSky();
      yield* this.warpRun();
    }
  }

  /** White, or black for those who asked for no flashes. */
  private cover(): void {
    (settings.flashes ? this.stage.fx.flash : this.stage.fx.dark).value = 1;
  }

  /** Covers the screen, does the work that would otherwise stutter, and shows the new cast to the GPU once. */
  private *behindTheCurtain(spec: (typeof SECTORS)[number]): Script {
    this.covered = true;
    this.ready = null;
    // The world behind the cover stands still: nobody dies where they cannot see.
    this.flying = false;
    yield;
    yield;
    this.theatre.setRock(spec.rock);
    this.effects.setRock(spec.rock);
    this.theatre.parade(BOSS_CAST[spec.id] ?? [], this.stage.camera);
    yield;
    yield;
    this.theatre.dismiss();
    yield* this.setSky(spec.id);
    this.ready = spec.id;
  }

  /** Two frames for whatever was just put on stage, then the cover fades. */
  private *reveal(): Script {
    this.covered = true;
    yield;
    yield;
    this.covered = false;
    this.stage.fx.dark.value = 0;
    this.effects.flash = 1.3;
  }

  private *wait(seconds: number): Script {
    for (let t = 0; t < seconds; t += this.real) yield;
  }

  private *climbIn(): Script {
    for (this.dive = 0.001; this.dive < 1; this.dive = Math.min(1, this.dive + this.real / 1.1)) yield;
    this.stage.fx.flash.value = 1;
  }

  /** Makes a clean world and seats the player in it with what they have earned. */
  private enter(): World {
    const w = new World(settings.difficulty);
    const { run } = this;
    w.level = run.sector % SECTORS.length;
    w.loop = Math.floor(run.sector / SECTORS.length);
    w.score = run.score;
    for (const id of run.boons) w.ship.add(UPGRADES.find((u) => u.id === id)!);
    w.events.length = 0;
    w.ship.feathers = Infinity;
    w.ship.hole = run.hole;
    w.ship.weapon = run.weapon;
    if (this.sky) {
      w.sun.copy(this.sky.sunDirection);
      this.suns[0]!.position.copy(w.sun);
    }
    this.clearStage();
    this.w = w;
    this.flying = true;
    this.falling = false;
    this.pace = 1;
    this.ship.root.visible = false;
    this.stage.cockpit.visible = true;
    this.hud.show(true);
    return w;
  }

  /** A checkpoint: from here on, a fall or a closed tab comes back to this moment. */
  private checkpoint(sector: number, goal: number): void {
    const { w } = this;
    this.run = { id: this.run.id, sector, goal, score: w.score, boons: w.ship.boons.filter((b) => b.boon.sort).map((b) => b.boon.id), hole: w.ship.hole, weapon: w.ship.weapon };
    saveRun(this.run);
    if (w.score) fileScore({ id: this.run.id, points: w.score });
  }

  private *sector(): Script {
    const { sector, goal: from } = this.run;
    const spec = SECTORS[sector % SECTORS.length]!;
    if (this.ready !== spec.id) yield* this.behindTheCurtain(spec);
    const w = this.enter();
    build(w, spec);
    w.ship.settle(new THREE.Vector3(), 0);
    this.checkpoint(sector, from);
    this.wall.mesh.visible = true;
    this.sound.music(spec.id);
    this.sound.intensity = 0;
    reach(Math.min(sector, SECTORS.length - 1));
    yield* this.reveal();

    const arriving = this.arrived !== sector;
    if (arriving) {
      this.arrived = sector;
      this.hud.announce(spec.number, spec.line);
      // One stroke for sorrow, two for mirth.
      this.tolls = (sector % SECTORS.length) + 1;
      this.untilToll = 0;
    }
    yield* this.wait(arriving ? 3 : 1.4);

    for (let i = from; i < spec.goals.length; i++) {
      w.begin(spec.goals[i]!);
      while (w.goal) yield;
      // At once, so that a last missile cannot take back what is done.
      this.checkpoint(sector, i + 1);
      // Once the last goal is met the sector is yours, and nothing in it can hurt you any more.
      if (i + 1 === spec.goals.length) w.ship.grace = Infinity;
      yield* this.wait(2.4);
    }
    if (spec.id === 'devil') return this.checkpoint(sector + 1, 0);
    this.sound.play('gateOpen');
    let left = false;
    w.begin(leaveBy(() => (left = true)));
    while (!left) yield;
    this.checkpoint(sector + 1, 0);
  }

  private *warpRun(): Script {
    this.sound.play('warpIn');
    const jumped = performance.now();
    // Everything the next sector needs is made now, in the white of the gate, so the far end opens at once.
    yield* this.behindTheCurtain(SECTORS[this.run.sector % SECTORS.length]!);
    // The sound of the jump lands 1.1 s in, and that is when the tunnel opens.
    while (performance.now() < jumped + 1060) yield;
    const w = this.enter();
    enterWarp(w, clamp(this.run.sector / 9, 0, 1));
    this.haze.density = 0;
    this.wall.mesh.visible = false;
    this.warpView = new WarpView(w);
    this.stage.world.add(this.warpView.root);
    this.sound.music('warp');
    yield* this.reveal();
    while (warpProgress(w) < 1) yield;
    this.checkpoint(this.run.sector, 0);
    this.sound.play('warpOut');
  }

  private *setSky(id: SkyId): Script {
    this.wanted = id;
    // Leaving halfway drops this script but not the painting. It is hung when it is done, unless another was ordered.
    if (this.skyId !== id) void this.paintSky(id).then((sky) => (this.wanted === id ? this.useSky(sky, id) : sky.dispose()));
    while (this.skyId !== id) yield;
  }
  private wanted: SkyId | null = null;
  private skyId: SkyId | null = null;
  /** The sector whose sky, rock and cast are on hand. */
  private ready: SkyId | null = null;

  /** What seven sectors stood in the way of. */
  private *openSky(): Script {
    this.sound.music('victory');
    yield* this.wait(3.5);
    this.covered = true;
    this.flying = false;
    this.ready = null;
    yield* this.setSky('heaven');
    this.outside();
    yield;
    yield;
    this.covered = false;
    this.stage.fx.dark.value = 0;
    this.script = null;
    this.input.exit();
    this.screens.won(this.run);
  }

  /** No menu and no mouse lost: one line of advice, then a click and you are back. */
  private *fall(): Script {
    const { w } = this;
    this.sound.play('death');
    this.sound.music('defeat');
    this.fx.explode(w.ship.body.at.clone().addScaledVector(w.ship.forward, 16), 9);
    this.fx.jolt(1);
    this.hud.fall(FALLS[w.ship.hurtBy] ?? 'The Keepers have their ship back.');
    for (let t = 0; t < 1.2 || !(this.input.pressed('fire') || this.input.pressed('boost')); t += this.real) {
      this.pace = Math.max(0.03, 0.4 - t * 0.4);
      this.stage.fx.dark.value = smooth(clamp((t - 0.4) / 1.1, 0, 1)) * 0.8;
      yield;
    }
    this.retry();
  }

  private clearStage(): void {
    this.theatre.clear();
    this.fx.clear();
    this.effects.clear();
    this.warpView?.dispose(this.w);
    this.warpView = null;
    this.hud.fall('');
    this.hud.clearHint();
    this.tolls = 0;
    this.stage.fx.dark.value = 0;
    this.haze.density = HAZE;
  }

  // One frame.

  private frame(now: number): void {
    const ms = now - this.last;
    this.last = now;
    this.stage.watchSpeed(ms);
    this.real = Math.min(0.05, Math.max(0.001, ms / 1000));
    this.screens.poll();
    if (this.paused) return;
    this.input.update(this.real);
    this.script?.next();
    if (this.flying) this.fly(this.real);
    else this.idle(this.real);
    this.sky?.root.position.copy(this.stage.camera.position);
    this.sky?.update(now / 1000);
    if (this.covered) this.cover();
    this.stage.render();
    this.input.endFrame();
  }

  private fly(real: number): void {
    const { w } = this;
    // A heavy hit freezes the world for a few hundredths of a second.
    if (!this.falling) this.pace = Math.min(1, this.pace + real / 0.6);
    const step = real * (this.effects.stall > 0 ? 0.08 : 1) * this.pace;
    if (this.input.pad) this.steady(w);
    const { x, y } = this.input.look;
    const before = w.time;
    w.step(step, this.input);
    this.effects.play(w);
    this.hud.listen(w.events);
    if (w.ship.body.hp <= 0 && !this.falling) {
      this.falling = true;
      this.script = this.fall();
    }
    if (this.tolls && (this.untilToll -= real) <= 0) {
      this.tolls--;
      this.untilToll = 1.1;
      this.sound.play('bell');
    }
    this.hud.device(this.input.pad);
    this.coach.update(w, this.hud, real, this.input.pad);
    this.pilot.update(w, real, { x, y }, this.input.move, this.fx.shake);
    this.theatre.update(w, w.time - before);
    this.warpView?.update(w);
    this.dust.update(this.stage.camera.position, w.ship.body.velocity);
    this.wall.update(this.stage.camera.position, w.time);
    this.effects.update(w, w.time - before, real);
    this.hud.update(w, real);
    this.mood(w, real);
  }

  /** Sticks are less exact than a mouse, so the view slows while it crosses a foe. */
  private steady(w: World): void {
    const { ship } = w;
    const near = w.bodies.some((b) => b.side === 'them' && b.hp > 0 && b.at.clone().sub(ship.body.at).angleTo(ship.forward) < 0.07 + b.radius / b.at.distanceTo(ship.body.at));
    if (near) [this.input.look.x, this.input.look.y] = [this.input.look.x * 0.5, this.input.look.y * 0.5];
  }

  /** The score follows the fight. */
  private mood(w: World, real: number): void {
    const foes = w.bodies.filter((b) => b.side === 'them' && b.hp > 0 && b.kind.speed).length;
    const boss = w.marks.some((b) => b.hp > 0 && BOSSES[b.kind.name]);
    const want = w.warp ? 0.8 : boss || w.ship.feathers === 1 ? 1 : foes ? clamp(0.4 + foes * 0.05, 0, 0.9) : 0.1;
    this.sound.intensity = approach(this.sound.intensity, want, 1.5, real);
  }

  /** Behind the menus: the ship climbs towards the moon. On take-off the camera swoops over its back into the seat. */
  private idle(real: number): void {
    const { camera } = this.stage;
    if (this.ship.root.visible) {
      this.orbit += real * 0.1;
      const { root } = this.ship;
      root.position.set(0, Math.sin(this.orbit * 5) * 0.25, 0);
      root.rotation.set(0.45, -0.71 + Math.sin(this.orbit) * 0.12, -0.2 + Math.sin(this.orbit * 3.1) * 0.06);
      root.updateMatrixWorld();
      const k = this.dive ** 3;
      camera.fov = 44 + 28 * k;
      camera.updateProjectionMatrix();
      camera.position.set(-11.4, 3, 30).lerp(root.localToWorld(new THREE.Vector3(0, 2.5, -4)), k);
      camera.lookAt(new THREE.Vector3(-9.4, 1.8, -1).lerp(root.localToWorld(new THREE.Vector3(0, 1, -80)), Math.min(1, this.dive * 1.25) ** 2));
      camera.updateMatrixWorld();
      this.suns[0]!.position.set(-0.2, 0.8, 0.7);
      const wake = new THREE.Vector3(0, 0, 26).applyQuaternion(root.quaternion);
      // Three puffs a frame, spread along the way, so the exhaust is a line and not a row of beads.
      for (const e of this.ship.engines) for (let i = 0; i < 3; i++) this.fx.trail(e.clone().applyMatrix4(root.matrixWorld).addScaledVector(wake, (real * i) / 3), wake, 0x2be3c4, 1.1);
      this.dust.update(camera.position, wake.negate());
    }
    this.fx.update(real, real);
    this.stage.fx.flash.value = Math.max(0, this.stage.fx.flash.value - real * 2);
  }
}
