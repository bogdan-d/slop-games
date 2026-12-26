import { clamp, pick, rand } from '../core/math.ts';

/** Inside radius of the warp tunnel in metres. */
export const TUNNEL = 34;
/** Half the width of the ship as far as gates care. Smaller than it looks, so grazes are forgiven. */
export const SHIP = 2.6;
/** Fastest the ship can cross the tunnel sideways, m/s. */
export const SIDESTEP = 62;

/**
 * A barrier across the tunnel, described in its flat cross-section: x right, y up, metres from the centre.
 * - bars: `count` arms through the centre, each `size` half-wide, turning.
 * - half: everything on one side of a line that sits `offset` from the centre, turning.
 * - iris: everything outside a hole of radius `size` centred at `x`, `y`.
 * - pane: a full disc of glass. Shoot it out.
 */
export interface Gate {
  kind: 'bars' | 'half' | 'iris' | 'pane';
  /** Distance along the tunnel. */
  s: number;
  turn: number;
  rate: number;
  count: number;
  size: number;
  offset: number;
  x: number;
  y: number;
}

/** Whether a ship centred at x, y would touch this gate at `time`. */
export function solid(gate: Gate, x: number, y: number, time: number, margin = SHIP): boolean {
  const a = gate.turn + gate.rate * time;
  switch (gate.kind) {
    case 'bars':
      for (let i = 0; i < gate.count; i++) {
        const b = a + (i * Math.PI) / gate.count;
        if (Math.abs(y * Math.cos(b) - x * Math.sin(b)) < gate.size + margin) return true;
      }
      return false;
    case 'half':
      return x * Math.cos(a) + y * Math.sin(a) > gate.offset - margin;
    case 'iris':
      return Math.hypot(x - gate.x, y - gate.y) > gate.size - margin;
    case 'pane':
      return true;
  }
}

const blank = { turn: 0, rate: 0, count: 0, size: 0, offset: 0, x: 0, y: 0 };

/** Lays out one run. `level` 0 to 1 tightens gaps and spins bars faster. */
export function layGates(length: number, level: number): Gate[] {
  const gates: Gate[] = [];
  let last: Gate['kind'] | null = null;
  for (let s = 700; s < length - 450; s += rand(300, 380) - level * 40) {
    const kind = pick((['bars', 'half', 'iris', 'pane'] as const).filter((k) => k !== last));
    last = kind;
    const turn = rand(0, Math.PI * 2);
    const spin = (Math.random() < 0.5 ? -1 : 1) * rand(0.25, 0.55 + level * 0.5);
    if (kind === 'bars') gates.push({ ...blank, kind, s, turn, rate: spin, count: level > 0.4 && Math.random() < 0.5 ? 2 : 1, size: 2.4 + level * 1.2 });
    else if (kind === 'half') gates.push({ ...blank, kind, s, turn, rate: spin * 0.6, offset: rand(-6, 6) - level * 3 });
    else if (kind === 'iris') {
      const size = 15 - level * 3.5;
      const reach = rand(0, TUNNEL - size - 3);
      gates.push({ ...blank, kind, s, size, x: Math.cos(turn) * reach, y: Math.sin(turn) * reach });
    } else gates.push({ ...blank, kind, s });
  }
  return gates;
}

/**
 * The comfortable way through: for each gate, an open spot near where the ship already is, with room to spare.
 * Shards are strung along it, and tests use it to prove every run can be flown.
 */
export function goodLine(gates: readonly Gate[], speed: number): { s: number; x: number; y: number }[] {
  const line = [{ s: 0, x: 0, y: 0 }];
  for (const gate of gates) {
    const from = line[line.length - 1]!;
    if (gate.kind === 'pane') continue;
    const time = gate.s / speed;
    let best = { cost: Infinity, x: 0, y: 0 };
    for (let r = 0; r <= TUNNEL - 5; r += 3) {
      for (let k = 0; k < (r === 0 ? 1 : 24); k++) {
        const [x, y] = [Math.cos((k / 24) * Math.PI * 2) * r, Math.sin((k / 24) * Math.PI * 2) * r];
        // Prefer spots that stay open a little before and after, then the nearest.
        let tight = 0;
        for (const slack of [-0.12, 0, 0.12]) if (solid(gate, x, y, time + slack, SHIP + 2.5)) tight++;
        if (tight === 3 || solid(gate, x, y, time)) continue;
        const cost = Math.hypot(x - from.x, y - from.y) + tight * 40;
        if (cost < best.cost) best = { cost, x, y };
      }
    }
    line.push({ s: gate.s, x: best.x, y: best.y });
  }
  return line;
}

/** Position on the good line at distance `s`, eased between gates. */
export function onLine(line: readonly { s: number; x: number; y: number }[], s: number): { x: number; y: number } {
  const i = line.findIndex((p) => p.s > s);
  if (i <= 0) return line[i < 0 ? line.length - 1 : 0]!;
  const [a, b] = [line[i - 1]!, line[i]!];
  const t = clamp((s - a.s) / (b.s - a.s), 0, 1);
  const k = t * t * (3 - 2 * t);
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
}
