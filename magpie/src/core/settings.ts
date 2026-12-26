import type { Quality } from './stage.ts';

export type Difficulty = 'easy' | 'normal' | 'hard';

const calm = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const DEFAULTS = {
  difficulty: 'normal' as Difficulty,
  sensitivity: 1,
  invertY: false,
  /** Vertical field of view in degrees. */
  fov: 70,
  music: 0.7,
  effects: 0.9,
  quality: 'high' as Quality,
  /** 0 to 1. Camera lean and shake, zoom kick, blur. */
  motion: calm ? 0 : 1,
  /** Full-screen flashes and white-hot explosions. */
  flashes: !calm,
};
export type Settings = typeof DEFAULTS;

export interface Score {
  /** The run it belongs to. */
  id: number;
  points: number;
}

/** Storage can be blocked (private windows, some browsers with files). Then this visit is remembered, and no longer. */
const visit = new Map<string, unknown>();

function read<T>(key: string, fallback: T): T {
  if (visit.has(key)) return visit.get(key) as T;
  try {
    const text = localStorage.getItem(`magpie.${key}`);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown): void {
  visit.set(key, value);
  try {
    localStorage.setItem(`magpie.${key}`, JSON.stringify(value));
  } catch {
    // Nothing useful to do: play on without saving.
  }
}

export const settings: Settings = { ...DEFAULTS, ...read<Partial<Settings>>('settings', {}) };
export const saveSettings = (): void => write('settings', settings);

/** What survives from one part of the game to the next: a retry, or a visit tomorrow, starts from here. */
export interface Run {
  /** When it began. Tells runs apart in the score table. */
  id: number;
  /** Counts on past seven: the rhyme loops. */
  sector: number;
  /** Which goal of the sector comes next. */
  goal: number;
  score: number;
  /** Ids of the upgrades stolen so far. */
  boons: string[];
  hole: number;
  weapon: number;
}
export const savedRun = (): Run | null => read<Run | null>('run', null);
export const saveRun = (run: Run): void => write('run', run);

/** The furthest sector ever reached. */
export const reached = (): number => read('reached', 0);
export const reach = (sector: number): void => write('reached', Math.max(reached(), sector));

/** Lessons already learned, so they are never taught twice. */
export const lessons = (): string[] => read<string[]>('lessons', []);
export const saveLessons = (ids: string[]): void => write('lessons', ids);

export const bestScores = (): Score[] => read<Score[]>('scores', []);

/** Keeps the top five. A run holds one place, however often it is filed. */
export function fileScore(score: Score): void {
  const rest = bestScores().filter((s) => s.id !== score.id);
  write('scores', [...rest, score].sort((a, b) => b.points - a.points).slice(0, 5));
}
