import * as THREE from 'three';
import type { Cockpit } from '../art/cockpit.ts';
import { approach, clamp, rand } from '../core/math.ts';
import { settings } from '../core/settings.ts';
import type { Stage } from '../core/stage.ts';
import type { World } from '../play/world.ts';
import { type BlipKind, Radar } from '../ui/radar.ts';

const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

/** The pilot's head and hands: camera, cockpit sway, and the instruments on the dash. */
export class Pilot {
  private readonly stage: Stage;
  readonly cockpit: Cockpit;
  private readonly radar: Radar;
  private bank = 0;
  private readonly lag = new THREE.Vector2();
  private readonly push = new THREE.Vector3();
  private rush = 0;
  private weapon = -1;
  private readonly q = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();
  private readonly before = new THREE.Vector3();

  constructor(stage: Stage, cockpit: Cockpit) {
    this.stage = stage;
    this.cockpit = cockpit;
    this.radar = new Radar(cockpit.radar);
    stage.cockpit.add(cockpit.root, this.radar.stalks.mesh);
  }

  /** `look` is this frame's turn in radians, `shake` 0 to 1. */
  update(w: World, real: number, look: { x: number; y: number }, move: { x: number }, shake: number): void {
    const { ship } = w;
    const { camera, fx } = this.stage;
    const { motion } = settings;
    const speed = ship.body.velocity.length();

    // The cockpit leans into a turn, the view only hints at it. The horizon itself never drifts.
    const lean = clamp(-move.x * 0.05 - (look.x / Math.max(real, 0.004)) * 0.02, -0.12, 0.12) * motion;
    this.bank = approach(this.bank, lean, 0.16, real);
    camera.position.copy(ship.body.at);
    camera.quaternion.copy(ship.body.facing).multiply(this.q.setFromAxisAngle(Z, this.bank * 0.3));
    const jolt = shake * shake * 0.022 * motion;
    if (jolt > 0) camera.quaternion.multiply(this.q.setFromAxisAngle(X, rand(-jolt, jolt))).multiply(this.q.setFromAxisAngle(Y, rand(-jolt, jolt)));

    this.rush = approach(this.rush, ship.boosting ? 1 : ship.kick > 0 ? 0.8 : w.warp ? 0.45 : 0, ship.kick > 0 ? 0.04 : 0.16, real);
    camera.fov = settings.fov + this.rush * 9 * motion;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    fx.rush.value = this.rush * 0.7 * motion;

    // The cockpit has weight: it trails the view and settles back. Any further and the dash would hide the fight.
    this.lag.x = approach(this.lag.x + look.x * 0.24, 0, 0.09, real);
    this.lag.y = approach(this.lag.y + look.y * 0.24, 0, 0.09, real);
    this.lag.clampLength(0, 0.04);
    const accel = this.v.subVectors(ship.body.velocity, this.before).applyQuaternion(this.q.copy(ship.body.facing).invert());
    this.before.copy(ship.body.velocity);
    this.push.addScaledVector(accel, -0.00022).multiplyScalar(Math.exp(-real / 0.14)).clampLength(0, 0.035);
    const { root } = this.cockpit;
    root.quaternion.copy(camera.quaternion).multiply(this.q.setFromAxisAngle(Y, this.lag.x)).multiply(this.q.setFromAxisAngle(X, -this.lag.y));
    root.quaternion.multiply(this.q.setFromAxisAngle(Z, this.bank * 0.6));
    root.position.copy(this.push).applyQuaternion(camera.quaternion);
    root.updateMatrixWorld(true);

    if (this.weapon !== ship.weapon) this.cockpit.setWeapon((this.weapon = ship.weapon) as 0 | 1 | 2 | 3);
    this.cockpit.update(real, {
      speed: speed / 74, boost: this.rush, charge: ship.weapon === 3 ? ship.rail : 0, energy: ship.energy / 100,
      hurt: settings.flashes ? Math.max(0, 1 - ship.quiet * 2) : 0, talon: ship.held ? 1 : 0,
    });
    this.sweep(w);
  }

  private readonly inverse = new THREE.Quaternion();
  /** Everything worth knowing about, on the radar. */
  private sweep(w: World): void {
    const { body } = w.ship;
    this.inverse.copy(body.facing).invert();
    const contact = (at: THREE.Vector3, kind: BlipKind): void => this.radar.add(this.v.subVectors(at, body.at).applyQuaternion(this.inverse), kind);
    for (const b of w.bodies) {
      if (b.hp <= 0) continue;
      if (b.side === 'them') contact(b.at, b.armed && b.kind.name === 'missile' ? 'shot' : 'foe');
      else if (b.kind.take && b.kind.name !== 'shard') contact(b.at, w.marks.includes(b) ? 'goal' : 'loot');
    }
    this.radar.flush();
  }

  /** World position of a gun's muzzle as the pilot sees it. */
  muzzle(side: 0 | 1, out: THREE.Vector3): THREE.Vector3 {
    return this.cockpit.root.localToWorld(out.copy(this.cockpit.muzzles[side])).add(this.stage.camera.position);
  }
}
