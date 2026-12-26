import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type Gate, goodLine, layGates, SIDESTEP, SHIP, solid } from './gates.ts';

const gate = (part: Partial<Gate>): Gate => ({ kind: 'bars', s: 0, turn: 0, rate: 0, count: 1, size: 2, offset: 0, x: 0, y: 0, ...part });

test('each kind of gate is solid where it is drawn and open where it is not', () => {
  const bar = gate({ kind: 'bars', turn: Math.PI / 2, rate: Math.PI / 2 });
  assert.equal(solid(bar, 0, 20, 0), true, 'upright bar blocks the top');
  assert.equal(solid(bar, 20, 0, 0), false, 'upright bar leaves the side open');
  assert.equal(solid(bar, 20, 0, 1), true, 'a second later it has turned to block the side');

  const half = gate({ kind: 'half', turn: 0, offset: 0 });
  assert.equal(solid(half, 10, 0, 0), true);
  assert.equal(solid(half, -10, 0, 0), false);

  const iris = gate({ kind: 'iris', x: 10, y: 0, size: 12 });
  assert.equal(solid(iris, 10, 0, 0), false);
  assert.equal(solid(iris, 10 + 12 - SHIP / 2, 0, 0), true, 'the edge of the ship would clip the rim');
});

test('every run can be flown: the good line is always open and never needs more than half the ship\'s sidestep', () => {
  for (let run = 0; run < 400; run++) {
    const level = run / 400;
    const speed = 185 + level * 60;
    const gates = layGates(5200, level);
    const line = goodLine(gates, speed);
    assert.ok(gates.length >= 9, `only ${gates.length} gates`);
    for (const g of gates) {
      const at = line.find((p) => p.s === g.s);
      if (g.kind === 'pane') continue;
      assert.ok(at && !solid(g, at.x, at.y, g.s / speed), `blocked ${g.kind} at level ${level}`);
    }
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const pace = Math.hypot(b.x - a.x, b.y - a.y) / ((b.s - a.s) / speed);
      assert.ok(pace < SIDESTEP / 2 + 1, `needs ${pace.toFixed(0)} m/s sideways at level ${level}`);
    }
  }
});
