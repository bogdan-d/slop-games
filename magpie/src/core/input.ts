import { settings } from './settings.ts';

export type Action =
  | 'fire' | 'swarm' | 'boost' | 'talon' | 'shriek' | 'singularity' | 'face'
  | 'weapon1' | 'weapon2' | 'weapon3' | 'weapon4' | 'next' | 'previous' | 'pause';

// R, C and Ctrl stay free on purpose: shooter reflexes tap them all the time.
const KEYS: Record<string, Action> = {
  ShiftLeft: 'boost', ShiftRight: 'boost', Space: 'boost', KeyE: 'talon', KeyF: 'shriek', KeyG: 'singularity', Tab: 'face', KeyQ: 'face',
  Digit1: 'weapon1', Digit2: 'weapon2', Digit3: 'weapon3', Digit4: 'weapon4',
};
const MOUSE: Record<number, Action> = { 0: 'fire', 1: 'talon', 2: 'swarm' };
// Standard gamepad layout, by button index.
const PAD: Record<number, Action> = {
  7: 'fire', 6: 'swarm', 0: 'boost', 5: 'talon', 1: 'shriek', 3: 'singularity', 4: 'face', 15: 'next', 14: 'previous', 9: 'pause',
};

/** Browsers refuse to take the mouse again until 1.25 s after Esc gave it back. */
const RELOCK_MS = 1300;

/** Radians of turn per pixel of mouse travel at sensitivity 1. */
const MOUSE_TURN = 0.0019;
const deadzone = (v: number): number => (Math.abs(v) < 0.14 ? 0 : Math.sign(v) * ((Math.abs(v) - 0.14) / 0.86) ** 1.6);

/** Turns keyboard, mouse and gamepad into one set of actions, a look delta and a move vector. */
export class Input {
  /** Movement wish: x right, y forward, each -1 to 1. */
  readonly move = { x: 0, y: 0 };
  /** Radians to turn this frame: x right, y up. Reset by `endFrame`. */
  readonly look = { x: 0, y: 0 };
  /** True while the last look input came from a gamepad stick. */
  pad = false;
  /** Called when the player leaves the game (Esc, lost focus, hidden tab). */
  onLeave: () => void = () => {};

  private readonly canvas: HTMLElement;
  private readonly keys = new Set<string>();
  private readonly held = new Set<Action>();
  private readonly padHeld = new Set<Action>();
  /** Pad buttons still down from the menu. They count again once let go. */
  private readonly stale = new Set<Action>();
  private readonly fresh = new Set<Action>();
  private readonly cursor = { x: 0, y: 0 };
  /** The mouse cannot be captured here, so its distance from the centre of the screen steers instead. */
  private steerByCursor = false;
  private everLocked = false;
  private lostAt = -Infinity;
  private skipMove = false;
  private wheelAt = 0;
  private active = false;

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      const action = KEYS[e.code];
      if (action || e.code.startsWith('Arrow')) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Escape' || e.code === 'KeyP') {
        // This press opens the menu. It must not reach it and close it again.
        e.stopImmediatePropagation();
        this.leave();
      }
      else if (action) this.press(action);
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      const action = KEYS[e.code];
      if (action) this.held.delete(action);
    });
    addEventListener('mousedown', (e) => {
      const action = MOUSE[e.button];
      if (!this.active || !action) return;
      e.preventDefault();
      this.press(action);
    });
    addEventListener('mouseup', (e) => {
      const action = MOUSE[e.button];
      if (action) this.held.delete(action);
    });
    addEventListener('contextmenu', (e) => this.active && e.preventDefault());
    addEventListener(
      'wheel',
      (e) => {
        // One step per notch: trackpads send dozens of events for one swipe.
        if (!this.active || e.deltaY === 0 || e.timeStamp - this.wheelAt < 120) return;
        this.wheelAt = e.timeStamp;
        this.fresh.add(e.deltaY > 0 ? 'next' : 'previous');
      },
      { passive: true },
    );
    addEventListener('mousemove', (e) => {
      if (!this.active) return;
      this.cursor.x = (e.clientX / innerWidth) * 2 - 1;
      this.cursor.y = 1 - (e.clientY / innerHeight) * 2;
      if (document.pointerLockElement !== this.canvas) return;
      // The first move after a capture, and the odd wild one, can be a jump the hand never made.
      const wild = Math.abs(e.movementX) > innerWidth / 3 || Math.abs(e.movementY) > innerHeight / 3;
      if (this.skipMove || wild) return void (this.skipMove = false);
      this.pad = false;
      this.turn(e.movementX * MOUSE_TURN, -e.movementY * MOUSE_TURN);
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) {
        this.everLocked = this.skipMove = true;
        return;
      }
      this.lostAt = performance.now();
      if (!this.pad && !this.steerByCursor) this.leave();
    });
    addEventListener('beforeunload', (e) => this.active && e.preventDefault());
    addEventListener('blur', () => this.leave());
    document.addEventListener('visibilitychange', () => document.hidden && this.leave());
  }

  /**
   * Take the controls. Must run inside a click or key press. Resolves false when the mouse could not be
   * taken this time and the player should click again.
   */
  async enter(): Promise<boolean> {
    if (!this.pad) {
      this.steerByCursor = false;
      let locked = await this.lock();
      const wait = this.lostAt + RELOCK_MS - performance.now();
      if (!locked && wait > 0) {
        await new Promise((r) => setTimeout(r, wait));
        locked = await this.lock();
      }
      if (!locked && this.everLocked) return false;
      this.steerByCursor = !locked;
    }
    this.stale.clear();
    for (const [index, action] of Object.entries(PAD)) if (this.padButton(Number(index))) this.stale.add(action);
    this.active = true;
    return true;
  }

  private async lock(): Promise<boolean> {
    // Raw deltas aim better. Browsers that cannot do it reject, so ask again without.
    for (const options of [{ unadjustedMovement: true }, undefined]) {
      try {
        await this.canvas.requestPointerLock(options);
        // Older browsers return nothing: the lock element tells the truth a moment later.
        await new Promise((r) => setTimeout(r, 30));
        if (document.pointerLockElement === this.canvas) return true;
      } catch {
        // Try the next way.
      }
    }
    return false;
  }

  /** Stop listening and give the mouse back, without reporting that the player left. */
  exit(): void {
    this.active = false;
    this.keys.clear();
    this.held.clear();
    this.padHeld.clear();
    this.fresh.clear();
    this.move.x = this.move.y = this.look.x = this.look.y = 0;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  isHeld(action: Action): boolean {
    return this.held.has(action) || this.padHeld.has(action);
  }

  /** True on the frame the action started. */
  pressed(action: Action): boolean {
    return this.fresh.has(action);
  }

  /** Read sticks and keys. Call once at the start of each frame with real seconds. */
  update(dt: number): void {
    if (!this.active) return;
    const key = (...codes: string[]): number => (codes.some((c) => this.keys.has(c)) ? 1 : 0);
    this.move.x = key('KeyD', 'ArrowRight') - key('KeyA', 'ArrowLeft');
    this.move.y = key('KeyW', 'ArrowUp') - key('KeyS', 'ArrowDown');
    if (this.steerByCursor) {
      const rate = (v: number): number => Math.sign(v) * Math.max(0, Math.abs(v) - 0.06) ** 1.4 * 2.6;
      this.turn(rate(this.cursor.x) * dt, rate(this.cursor.y) * dt * 0.8);
    }
    this.readPad(dt);
    const length = Math.hypot(this.move.x, this.move.y);
    if (length > 1) {
      this.move.x /= length;
      this.move.y /= length;
    }
  }

  /** Forget this frame's presses and look motion. Call once at the end of each frame. */
  endFrame(): void {
    this.fresh.clear();
    this.look.x = this.look.y = 0;
  }

  private get gamepad(): Gamepad | null {
    return navigator.getGamepads?.().find((p) => p?.connected && p.mapping === 'standard') ?? null;
  }

  private padButton(index: number): boolean {
    return (this.gamepad?.buttons[index]?.value ?? 0) > 0.35;
  }

  private readPad(dt: number): void {
    const pad = this.gamepad;
    if (!pad) return this.padHeld.clear();
    this.move.x += deadzone(pad.axes[0]!);
    this.move.y -= deadzone(pad.axes[1]!);
    const [x, y] = [deadzone(pad.axes[2]!), deadzone(pad.axes[3]!)];
    if (x || y) {
      this.pad = true;
      this.turn(x * 2.9 * dt, -y * 2.1 * dt);
    }
    for (const [index, action] of Object.entries(PAD)) {
      const down = this.padButton(Number(index));
      if (!down) this.stale.delete(action);
      if (this.stale.has(action)) continue;
      if (down && !this.padHeld.has(action)) {
        this.padHeld.add(action);
        if (action === 'pause') this.leave();
        else this.fresh.add(action);
      } else if (!down) this.padHeld.delete(action);
    }
  }

  private turn(x: number, y: number): void {
    this.look.x += x * settings.sensitivity;
    this.look.y += y * settings.sensitivity * (settings.invertY ? -1 : 1);
  }

  private press(action: Action): void {
    this.held.add(action);
    this.fresh.add(action);
  }

  private leave(): void {
    if (this.active) this.onLeave();
  }
}
