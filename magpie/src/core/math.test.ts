import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { aimError, approach, facing, intercept, sweep } from './math.ts';

const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);

test('sweep hits a sphere that a fast shot would step over', () => {
  const t = sweep(v(0, 0, 0), v(0, 0, -100), v(0, 1, -50), 2);
  assert.ok(Math.abs(t - (50 - Math.sqrt(3)) / 100) < 1e-9);
});

test('sweep ignores spheres behind, beyond and beside the move, and reports contact when starting inside', () => {
  assert.equal(sweep(v(0, 0, 0), v(0, 0, -10), v(0, 0, 5), 2), -1);
  assert.equal(sweep(v(0, 0, 0), v(0, 0, -10), v(0, 0, -20), 2), -1);
  assert.equal(sweep(v(0, 0, 0), v(0, 0, -10), v(3, 0, -5), 2), -1);
  assert.equal(sweep(v(0, 0, 0), v(0, 0, -10), v(1, 0, 0), 2), 0);
});

test('intercept makes shot and target arrive together', () => {
  const from = v(10, -4, 3);
  const target = v(-80, 40, -200);
  const velocity = v(60, -10, 25);
  const aim = intercept(from, target, velocity, 300, v(0, 0, 0));
  const time = aim.distanceTo(from) / 300;
  assert.ok(aim.distanceTo(target.clone().addScaledVector(velocity, time)) < 1e-6);
});

test('intercept falls back to the target when it can never be caught', () => {
  assert.deepEqual(intercept(v(0, 0, 0), v(0, 0, -100), v(0, 0, -500), 100, v(0, 0, 0)), v(0, 0, -100));
});

test('facing points the nose along the direction', () => {
  const dir = v(3, -2, 5).normalize();
  assert.ok(v(0, 0, -1).applyQuaternion(facing(dir, new THREE.Quaternion())).distanceTo(dir) < 1e-6);
});

test('approach gives the same result however the time is sliced', () => {
  let sliced = 0;
  for (let i = 0; i < 10; i++) sliced = approach(sliced, 5, 0.3, 0.05);
  assert.ok(Math.abs(sliced - approach(0, 5, 0.3, 0.5)) < 1e-9);
});

test('aiming dead at a crossing foe, ahead of it, or in between all count as on target', () => {
  const eye = v(0, 0, 0);
  const foe = v(0, 0, -200);
  const meet = v(30, 0, -200);
  const look = (x: number, y = 0): THREE.Vector3 => v(x, y, -200).normalize();
  for (const x of [0, 12, 30]) assert.ok(aimError(eye, look(x), foe, meet) < 0.002, `x ${x}`);
  assert.ok(Math.abs(aimError(eye, look(-10), foe, meet) - Math.atan(10 / 200)) < 0.002, 'behind the foe is measured from the foe');
  assert.ok(Math.abs(aimError(eye, look(15, 20), foe, meet) - Math.atan(20 / 200)) < 0.003, 'above the line is measured from the line');
});
