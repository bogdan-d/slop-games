import assert from 'node:assert/strict';
import { test } from 'node:test';
import { barsOf, notesAt, semitones, signs, type Part } from './notation.ts';
import { TRACKS } from './score.ts';

// The score is typed by hand, so these catch the slips a compiler cannot: a step too many, a wrong note.
const MOTIF = [0, 4, 5, 4, 2, 1, 0];
const HALF_STEPS = [1, 11];
const apart = (a: number, b: number): number => (((a - b) % 12) + 12) % 12;

for (const [name, tune] of Object.entries(TRACKS)) {
  const length = tune.beats * tune.grid;
  const bars = barsOf(tune);

  test(`${name}: patterns fit their sections`, () => {
    assert.ok(tune.once || bars.length >= 16, `${bars.length} bars before it repeats`);
    for (const { use, play } of tune.parts) {
      for (const [section, pattern] of Object.entries(play)) {
        const steps = signs(pattern).length;
        if (section === 'first' || section === 'last') {
          assert.ok(steps <= length, `${use} ${section}: ${steps} steps in a bar of ${length}`);
          continue;
        }
        const whole = bars.find((bar) => bar.section === section)!.count * length;
        assert.ok(steps % length === 0 && whole % steps === 0, `${use} ${section}: ${steps} steps in a section of ${whole}`);
      }
    }
  });

  test(`${name}: nothing rubs against the chord on a beat`, () => {
    bars.forEach((bar, i) => {
      for (let step = 0; step < length; step += tune.grid) {
        const { tones } = bar.chords[Math.floor((step / length) * bar.chords.length)]!;
        for (const part of tune.parts.filter(({ by }) => by !== 'drum')) {
          for (const { midi } of notesAt(part, tune, bar, step)) {
            const inChord = tones.some((tone) => apart(midi, 50 + tone) === 0);
            const rubs = tones.some((tone) => HALF_STEPS.includes(apart(midi, 50 + tone)));
            assert.ok(inChord || !rubs, `bar ${i + 1} beat ${step / tune.grid + 1}: ${part.use} plays ${midi}`);
          }
        }
      }
    });
  });

  test(`${name}: quotes the motif, straight or upside down`, () => {
    // Defeat begins in the middle: "sorrow, two for mirth".
    const motif = name === 'defeat' ? MOTIF.slice(2) : MOTIF;
    const scale = Array.from({ length: 40 }, (_, i) => 50 + semitones(tune.mode, i - 14));
    const quotes = (part: Part): boolean => {
      const midi = bars.flatMap((bar) => Array.from({ length }, (_, step) => notesAt(part, tune, bar, step)).flat().map((note) => note.midi));
      // A raised note counts as the step it was raised from.
      const steps = midi.map((note) => scale.findLastIndex((low) => low <= note));
      return [1, -1].some((way) => steps.some((first, i) => motif.every((step, k) => steps[i + k]! - first === way * (step - motif[0]!))));
    };
    assert.ok(tune.parts.some((part) => part.by === 'scale' && quotes(part)));
  });
}
