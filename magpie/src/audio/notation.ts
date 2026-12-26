import type { Instrument } from './instruments.ts';

/*
 * How the score is written down.
 *
 * Patterns are read one character per step. Spaces mean nothing.
 *     1 to 9, a to k   notes counted up from the lowest: 8 is an octave above 1
 *     z, y, x ...      notes counted down below 1
 *     #                raises the next note a semitone
 *     o                the whole chord
 *     -  holds   .  rests
 * Drums read 1 to 9 as how hard to hit. A pattern shorter than its section repeats.
 *
 * Chords are one word per bar, split evenly by slashes: a step of the scale, # or b to shift it, then
 * M for a major chord, d for a diminished seventh, p for a bare fifth, + to add the seventh.
 */

type Section = 'A' | 'B' | 'C';
/** One pattern per section. `first` and `last` replace the first and last bar of every section. */
export type Play = Readonly<Partial<Record<Section | 'first' | 'last', string>>>;

export interface Part {
  use: Instrument;
  /** What the numbers count: steps of the scale, steps above the root of the chord, or notes of the chord. */
  by: 'scale' | 'root' | 'chord' | 'drum';
  /** MIDI note. For a scale it is step 1. Roots and chords are folded into the octave above it. */
  low: number;
  gain: number;
  play: Play;
  pan?: number;
  /** A low-pass filter that opens from the first to the second cutoff over each section. */
  sweep?: readonly [hz: number, hz: number];
  /** Plays while the intensity is at least `from` and below `to`. */
  from?: number;
  to?: number;
}

export interface Tune {
  /** Beats a minute, beats in a bar, steps in a beat. */
  bpm: number;
  beats: number;
  grid: number;
  /** Semitones of the seven steps above D. */
  mode: readonly number[];
  form: readonly Section[];
  /** Trim that sets the track level with the others. */
  gain?: number;
  /** How unevenly the beat turns: 0.1 stretches and squeezes steps by a tenth, twice a bar. */
  lurch?: number;
  /** Ends instead of starting over. */
  once?: true;
  chords: Readonly<Partial<Record<Section, string>>>;
  parts: readonly Part[];
}

/** D below middle C, the home note of every track. */
const HOME = 50;

interface Chord {
  /** The seven steps above its root, in semitones above home. The third and fifth are the chord's own, even against the mode. */
  ladder: number[];
  /** The notes that make the chord. */
  tones: number[];
}

/** One bar in playing order. */
interface Bar {
  section: Section;
  /** Its place in the section, and how many bars the section has. */
  index: number;
  count: number;
  chords: Chord[];
}

interface Note {
  midi: number;
  /** Length in steps. */
  steps: number;
  /** 0 to 1. */
  force: number;
}

const wrap = (n: number, size: number): number => ((n % size) + size) % size;
/** Semitones from home to a step of the scale, counted from 0. */
export const semitones = (mode: readonly number[], step: number): number => mode[wrap(step, 7)]! + 12 * Math.floor(step / 7);
/** `1` is step 0, `a` is step 9 and `z` is step -1. */
const stepOf = (sign: string): number => (sign <= '9' ? Number(sign) - 1 : sign.charCodeAt(0) - (sign < 'l' ? 88 : 123));
/** Splits a pattern into steps. */
export const signs = (pattern: string): string[] => pattern.match(/#?\w|[-.]/g) ?? [];

function readChord(word: string, mode: readonly number[]): Chord {
  const step = Number(word.match(/\d/)![0]) - 1;
  const shift = word.startsWith('#') ? 1 : word.startsWith('b') ? -1 : 0;
  const ladder = Array.from({ length: 7 }, (_, i) => semitones(mode, step + i) + shift);
  const root = ladder[0]!;
  if (word.includes('M')) [ladder[2], ladder[4]] = [root + 4, root + 7];
  if (word.includes('d')) [ladder[2], ladder[4], ladder[6]] = [root + 3, root + 6, root + 9];
  const rungs = word.includes('p') ? [0, 4] : /[d+]/.test(word) ? [0, 2, 4, 6] : [0, 2, 4];
  return { ladder, tones: rungs.map((i) => ladder[i]!) };
}

/** The bars of a tune, written out in order. */
export const barsOf = ({ form, chords, mode }: Tune): Bar[] =>
  form.flatMap((section) => {
    const words = chords[section]!.split(' ');
    return words.map((word, index) => ({ section, index, count: words.length, chords: word.split('/').map((w) => readChord(w, mode)) }));
  });

/** What a part starts to play at one step of a bar. */
export function notesAt({ play, by, low }: Part, { mode, beats, grid }: Tune, { section, index, count, chords }: Bar, step: number): Note[] {
  const length = beats * grid;
  const special = index === 0 ? play.first : index === count - 1 ? play.last : undefined;
  const line = signs(special ?? play[section] ?? '');
  const at = special ? step : (index * length + step) % line.length;
  const sign = line[at];
  if (!sign || sign === '-' || sign === '.') return [];
  let steps = 1;
  while (line[at + steps] === '-') steps++;

  if (by === 'drum') return [{ midi: low, steps, force: Number(sign) / 9 }];
  // Beats lead, the steps right after them follow.
  const force = step % grid === 0 ? 1 : step % 2 ? 0.74 : 0.86;
  const rise = stepOf(sign.at(-1)!);
  if (by === 'scale') return [{ midi: low + semitones(mode, rise) + (sign.length - 1), steps, force }];

  const { ladder, tones } = chords[Math.floor((step / length) * chords.length)]!;
  const fold = (tone: number): number => low + wrap(HOME + tone - low, 12);
  if (by === 'root') return [{ midi: fold(ladder[0]!) - ladder[0]! + ladder[wrap(rise, 7)]! + 12 * Math.floor(rise / 7), steps, force }];
  const voiced = tones.map(fold).sort((a, b) => a - b);
  if (sign === 'o') return voiced.map((midi) => ({ midi, steps, force }));
  return [{ midi: voiced[rise % voiced.length]! + 12 * Math.floor(rise / voiced.length), steps, force }];
}
