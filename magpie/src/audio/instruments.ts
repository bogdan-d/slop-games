import type { Layer, Take } from './synth.ts';

export type Instrument = 'kick' | 'snare' | 'hat' | 'open' | 'crash' | 'swell' | 'tom' | 'bass' | 'pluck' | 'organ' | 'choir' | 'bell';

interface Timbre extends Take {
  /**
   * MIDI notes to render; the ones in between are played a little faster or slower. The score is all in D, so most
   * of these are D and A: the commonest notes then play at their own speed, which costs a fraction of the CPU.
   */
  notes: readonly number[];
  /** How much of it the chapel hears, 0 to 1. */
  space?: number;
  /** Loops for as long as the note lasts. */
  held?: true;
  /** Seconds to fade in and to die away after the note ends. Without a release it rings out. */
  attack?: number;
  release?: number;
  layers: (hz: number) => Layer[];
}

// A string plucked a seventh of the way along: rich, with every seventh harmonic missing.
const STRING = Array.from({ length: 22 }, (_, i) => Math.sin(((i + 1) * Math.PI) / 7) / (i + 1) ** 0.7);
// Drawbars, counted from the octave below: 16', 8', 5 1/3', 4', 2 2/3', 2' and 1'.
const PIPES = [0.45, 1, 0.12, 0.5, 0, 0.2, 0, 0.22, 0, 0, 0, 0.06, 0, 0, 0, 0.07];

export const INSTRUMENTS: Record<Instrument, Timbre> = {
  kick: {
    seconds: 0.36, level: -24, drive: 1.5, notes: [60],
    layers: () => [
      { wave: [1, 0.2], hz: [185, 0.014, 98, 0.05, 60, 0.3, 46], amp: [1, 0.05, 0.75, 0.34, 0] },
      { wave: 'triangle', hz: [1400, 0.01, 260], amp: [0.35, 0.018, 0] },
      { wave: 'hiss', band: 3200, amp: [0.25, 0.01, 0] },
    ],
  },
  snare: {
    seconds: 0.32, level: -25, space: 0.12, drive: 1.4, notes: [60],
    layers: () => [
      { wave: 'triangle', hz: [290, 0.02, 196], stack: [1, 1.5], amp: [0.55, 0.12, 0] },
      { wave: 'hiss', band: 2000, q: 0.5, high: 500, amp: [1.1, 0.03, 0.55, 0.26, 0] },
      { wave: 'hiss', high: 5000, amp: [0.3, 0.14, 0] },
    ],
  },
  hat: {
    seconds: 0.09, level: -33, space: 0.05, notes: [60],
    layers: () => [
      { wave: 'hiss', high: 7500, amp: [0.7, 0.012, 0.3, 0.075, 0] },
      { wave: 'square', hz: 540, stack: [1, 1.342, 1.666, 1.96, 2.62], high: 7000, amp: [0.2, 0.05, 0] },
    ],
  },
  open: {
    seconds: 0.4, level: -32, space: 0.06, notes: [60],
    layers: () => [
      { wave: 'hiss', high: 7000, amp: [0.6, 0.05, 0.4, 0.38, 0] },
      { wave: 'square', hz: 540, stack: [1, 1.342, 1.666, 1.96, 2.62], high: 7000, amp: [0.2, 0.3, 0] },
    ],
  },
  crash: {
    seconds: 2.4, level: -27, space: 0.2, wide: true, notes: [60],
    layers: () => [
      { wave: 'hiss', high: 3500, amp: [0.9, 0.15, 0.4, 2.3, 0] },
      { wave: 'hiss', band: 1200, q: 0.6, amp: [0.6, 0.5, 0] },
      { wave: 'square', hz: 420, stack: [1, 1.342, 1.666, 1.96, 2.62], high: 4500, amp: [0.12, 1.4, 0] },
    ],
  },
  // A cymbal played backwards. It peaks as it ends.
  swell: { seconds: 1.5, level: -27, wide: true, notes: [60], layers: () => [{ wave: 'hiss', band: [700, 1.42, 5200], q: 0.6, amp: [0, 0.7, 0.12, 1.42, 1, 1.47, 0] }] },
  tom: {
    seconds: 0.6, level: -25.5, space: 0.12, drive: 1.3, notes: [38, 45, 50],
    layers: (hz) => [
      { wave: [1, 0.25], hz: [hz * 1.7, 0.03, hz * 1.12, 0.15, hz], amp: [1, 0.06, 0.7, 0.55, 0] },
      { wave: 'hiss', band: 900, amp: [0.5, 0.03, 0] },
    ],
  },
  bass: {
    seconds: 1.3, level: -21, drive: 1.6, notes: [29, 33, 38, 45, 50, 57], release: 0.03,
    layers: (hz) => [
      { wave: 'sawtooth', hz, stack: [1, 1.007], low: [hz * 6 + 2200, 0.1, hz * 4 + 500, 0.7, hz * 3 + 250], q: 5, amp: [0.5, 0.5, 0.34, 1.25, 0] },
      { wave: 'square', hz: hz * 2.004, low: [hz * 6 + 1600, 0.1, hz * 4 + 400, 0.7, hz * 3 + 250], q: 3, amp: [0.3, 0.4, 0.16, 1.1, 0] },
    ],
  },
  pluck: {
    seconds: 1.6, level: -23.5, space: 0.3, notes: [50, 57, 62, 69, 74, 81], release: 0.12,
    layers: (hz) => [
      { wave: STRING, hz, low: [hz * 2.5 + 2600, 0.25, hz * 2 + 1100, 1.4, hz * 2 + 400], q: -3, amp: [0.8, 0.12, 0.45, 1.55, 0] },
      // The second set of strings, an octave up.
      { wave: STRING, hz: hz * 2.003, low: hz + 2600, q: -3, amp: [0.28, 0.9, 0] },
      { wave: 'hiss', band: 3000, amp: [0.14, 0.008, 0] },
    ],
  },
  organ: {
    seconds: 2.3, level: -25.5, space: 0.35, wide: true, notes: [45, 50, 57, 62, 69, 74], held: true, attack: 0.04, release: 0.2,
    layers: (hz) => [
      { wave: PIPES, hz: hz / 2, amp: [0, 0.05, 0.6], pan: -0.3 },
      { wave: PIPES, hz: hz / 2 + 0.5, low: 1800, amp: [0, 0.08, 0.3], pan: 0.6 },
      { wave: 'hiss', band: hz * 3, q: 3, amp: [0.3, 0.06, 0.02] },
    ],
  },
  choir: {
    seconds: 2.3, level: -26, space: 0.45, wide: true, notes: [50, 57, 62, 69, 74], held: true, attack: 0.4, release: 0.5,
    layers: (hz) => [
      { wave: 'sawtooth', hz, fm: [5, hz * 0.004], band: 520, q: 1.1, amp: 0.7, pan: -0.5 },
      { wave: 'sawtooth', hz: hz + 1, fm: [4.5, hz * 0.005], band: 950, q: 1.8, amp: 0.45, pan: 0.6 },
      { wave: 'sawtooth', hz: hz - 1.5, fm: [5.5, hz * 0.004], low: 700, amp: 0.35, pan: 0.3 },
      { wave: 'hiss', band: 2600, q: 0.8, amp: 0.05 },
    ],
  },
  bell: {
    seconds: 4.4, level: -22.5, space: 0.5, drive: 0.7, notes: [50, 57, 62, 69, 74], release: 0.6,
    layers: (hz) =>
      ([[0.5, 0.22, 5.5], [1, 0.9, 5.2], [1.19, 0.14, 3.8], [2, 0.6, 3.6], [3.01, 0.26, 2], [4.1, 0.16, 1.3], [5.4, 0.1, 0.7]] as const)
        .map(([ratio, amp, life]): Layer => ({ wave: 'sine', hz: hz * ratio, amp: [amp * 0.7, life, 0] }))
        .concat({ wave: 'hiss', band: 2400, amp: [0.18, 0.01, 0] }),
  },
};

/** One take for each note. Looped ones are tuned to whole Hz, so that two seconds hold whole cycles. */
export const notesOf = ({ notes, held, layers }: Timbre): Layer[][] =>
  notes.map((midi) => {
    const hz = 440 * 2 ** ((midi - 69) / 12);
    return layers(held ? Math.round(hz) : hz);
  });
