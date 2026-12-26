import type { Quaternion, Vector3 } from 'three';
import type { World } from './world.ts';

/** Who a thing fights for. The Talon, the Mirror and the Fledgling all work by changing this. */
export type Side = 'us' | 'them' | 'none';

/** What did the damage. Decides style bonuses and which effect plays. */
export type Cause = 'pulse' | 'scatter' | 'arc' | 'rail' | 'swarm' | 'toss' | 'chain' | 'shriek' | 'hole' | 'ram' | 'mirror' | 'wing' | 'foe' | 'crash';

export type Name =
  | 'ship' | 'rock' | 'wreck' | 'missile' | 'pearl'
  | 'mite' | 'shrike' | 'beater' | 'fowler' | 'warden' | 'turret' | 'snare'
  | 'padlock' | 'lantern' | 'halo' | 'egg' | 'serpent' | 'mask' | 'horn' | 'self' | 'fledgling'
  | 'relic' | 'ring' | 'gate' | 'repair' | 'cell' | 'overdrive' | 'mirror' | 'wingman' | 'shard';

/** What can be blamed for a hit, so the player can be told how to avoid it. */
export type Blame = Name | 'flare' | 'chain';

/** One row of data for each kind of solid thing. */
export interface Kind {
  name: Name;
  hp: number;
  radius: number;
  score?: number;
  /** The Talon can take it. */
  loose?: boolean;
  /** Ships slide along it instead of passing through. */
  solid?: boolean;
  /** Guns cannot scratch it. Thrown things can. */
  proof?: boolean;
  /** Appears where the body dies, and takes its place among the marks. */
  hides?: Kind;
  /** Left behind where the body dies, for whoever wants it. */
  leaves?: () => Kind;
  /** Goes off when the body dies. */
  burst?: Blast;
  /** Metres per second it is allowed to reach, for foes that steer. */
  speed?: number;
  /** Called once at birth. Returns what it does every step; private memory lives in the closure. Skipped while stunned. */
  mind?(self: Body, w: World): (dt: number) => void;
  /** Runs when our ship touches it, or the Talon reels it in. The body is then gone. */
  take?(w: World, self: Body): void;
  /** For things that are not a ball: the point of its spine nearest to `p`. `radius` is measured from there. */
  spine?(self: Body, p: Vector3, out: Vector3): Vector3;
}

/** Everything solid: ship, rocks, Keepers, boss parts, missiles, relics, rings, gates, powerups. */
export interface Body {
  readonly id: number;
  readonly kind: Kind;
  side: Side;
  at: Vector3;
  velocity: Vector3;
  facing: Quaternion;
  radius: number;
  /** 0 is gone, whether it was shot, thrown, rammed or taken. */
  hp: number;
  maxHp: number;
  /** Goes off on the first thing it touches that is not on its side. A throw sets this. */
  armed: boolean;
  /** Seconds without thinking. */
  stun: number;
  /** Seconds left of its turn to attack. Few Keepers have a turn at once, and those get an edge arrow. */
  turn: number;
  /** Shielded by a living Warden. Set again every step. */
  warded: boolean;
  /** 0 to 1: winding up an attack. The view glows with it. */
  charge: number;
  /** 0 to 1: just hit. */
  flash: number;
  /** Seconds until it goes off by itself, once lit. */
  fuse: number;
  /** What happens when it dies. Starts as the kind's; a throw may make it bigger. */
  burst: Blast | null;
  /** What a missile is after. */
  prey: Body | null;
  think: ((dt: number) => void) | null;
  /** Rocks tumble; the view picks one of four shapes by id. */
  spin: number;
  axis: Vector3;
}

/** A bolt. Too many and too simple to be a Body. */
export interface Shot {
  side: Side;
  cause: Cause;
  at: Vector3;
  velocity: Vector3;
  radius: number;
  damage: number;
  life: number;
  /** Seconds since it left the gun. */
  age: number;
  /** Who fired it. */
  by: Name;
}

/** A capsule that hurts now. Lives one step: whoever wants it pushes it again, so a dead or stunned owner has none. Rocks block it. */
export interface Beam {
  side: Side;
  from: Vector3;
  to: Vector3;
  radius: number;
  /** Per second to foes; the ship takes one fixed slap. 0 for an aiming line, a ward link or the Talon's tether. */
  damage: number;
  look: 'fence' | 'aim' | 'snipe' | 'ward' | 'tether' | 'arc';
  /** Who to blame for a burn. */
  by: Blame;
}

/** A sphere that pushes while it lasts and hurts when it ends. */
export interface Blast {
  cause: Cause;
  radius: number;
  damage: number;
  /** m/s at the centre. Negative pulls. */
  push: number;
  stun: number;
  /** 0 for an explosion, a few seconds for a black hole. */
  lasts: number;
}

export interface LiveBlast {
  blast: Blast;
  side: Side;
  at: Vector3;
  left: number;
  by: Blame;
}

/** Numbers that upgrades and powerups change. Rebuilt from the list of boons every step, so nothing is ever undone. */
export interface Stats {
  barrels: number;
  pellets: number;
  chains: number;
  railCharge: number;
  locks: number;
  toss: number;
  ram: number;
  shriekEvery: number;
  shriekRadius: number;
  holeKills: number;
  feathers: number;
  regen: number;
  wing: number;
  reach: number;
  haste: number;
  cost: number;
  points: number;
  mirror: boolean;
}

/** An upgrade (Infinity) or a timed powerup. */
export interface Boon {
  id: string;
  name: string;
  text: string;
  /** Upgrades come in three sorts, and the gates offer one of each. */
  sort?: 'gun' | 'gadget' | 'ship';
  seconds: number;
  apply(s: Stats): void;
}

/** What the player must do now. Marks are the bodies to get rid of, by shooting or by taking. */
export interface Goal {
  text: string;
  /** Called at the start of the goal. */
  begin(w: World): Body[];
  /** Later arrivals: called while few marks are left, until it returns null. */
  more?(w: World): Body[] | null;
}

/** What happened this step, for the eyes and ears. The rules never read it. */
export type Event =
  | { type: 'fire'; gun: number; side: 0 | 1 | 2 }
  | { type: 'hit'; at: Vector3; body: Body; cause: Cause; amount: number }
  | { type: 'ward'; at: Vector3 }
  | { type: 'die'; body: Body; cause: Cause; points: number; style: string | null }
  | { type: 'blast'; at: Vector3; blast: Blast; side: Side; ended: boolean }
  | { type: 'rail'; from: Vector3; to: Vector3 }
  | { type: 'hurt'; amount: number; from: Vector3; feather: boolean }
  | { type: 'bump'; at: Vector3; speed: number }
  | { type: 'mirrored'; at: Vector3 }
  | { type: 'take'; body: Body }
  | { type: 'boon'; boon: Boon }
  | { type: 'grab' | 'throw'; body: Body }
  | { type: 'arrive'; body: Body }
  | { type: 'shot'; body: Body; what: 'bolt' | 'orb' | 'missile' | 'snipe' | 'aim' | 'arm' }
  | { type: 'say'; text: string; style?: string }
  | { type: 'cue'; name: 'kick' | 'lock' | 'launch' | 'shriek' | 'hole' | 'denied' | 'ready' | 'shieldDown' | 'shieldBack' | 'goal' | 'roar' | 'pane' | 'scrape'; at?: Vector3; n?: number };
