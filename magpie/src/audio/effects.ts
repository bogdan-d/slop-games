import type { Loop, Sfx } from './sound.ts';
import { LOOP, LOOP_FROM, scaled, type Layer, type Take } from './synth.ts';

interface Effect extends Take {
  /** How many variations to render. Give more to anything that repeats quickly. */
  takes?: number;
  /** How much of it the chapel hears, 0 to 1. */
  space?: number;
  /** How far it pushes the music down, 0 to 1. */
  duck?: number;
  /** Musical: takes share one exact pitch, and `play` snaps it to the scale of the music. */
  tuned?: true;
  layers: readonly Layer[];
}

// Every track is in D, so every musical effect is built from D and A, the two notes all its modes share.
const [D2, A2, D3, A3, D4, A4, D5, A5, D6, A6] = [73.4, 110, 146.8, 220, 293.7, 440, 587.3, 880, 1174.7, 1760] as const;

/** Yours: a clear struck note, all octaves and no edge. */
const chime = (hz: number, at: number, amp: number, life: number): Layer[] => [
  { wave: 'sine', at, hz, amp: [amp * 0.7, life, 0] },
  { wave: 'sine', at, hz: hz * 2, amp: [amp, life * 0.7, 0] },
  { wave: 'sine', at, hz: hz * 4.01, amp: [amp * 0.35, life * 0.3, 0] },
  { wave: 'hiss', at, band: 5200, amp: [amp * 0.25, 0.008, 0] },
];
/** Theirs: struck iron. */
const iron = (hz: number, at: number, amp: number, life: number): Layer[] => [
  { wave: 'square', at, hz, stack: [1, 1.41, 1.93, 2.76, 3.42], band: hz * 5, q: 0.6, amp: [amp, 0.02, amp * 0.4, life, 0] },
  { wave: 'hiss', at, band: hz * 9, amp: [amp * 1.2, 0.015, 0] },
];
/** Danger: a tritone on two square waves. Nothing friendly ever uses it. */
const beep = (hz: number, at: number, amp: number, length: number): Layer => ({
  wave: 'square', at, hz, stack: [1, 1.414], low: 3800, high: 500, amp: [amp, length * 0.8, amp * 0.8, length, 0],
});
/** Fire and falling debris after a blast. */
const embers = (amp: number, life: number): Layer[] => [
  { wave: 'crackle', low: [2600, life, 1100], high: 450, amp: [0, 0.05, amp * 0.8, life * 0.4, amp * 0.5, life, 0] },
  { wave: 'crackle', band: 420, q: 0.7, amp: [0, 0.08, amp * 1.8, life * 0.8, 0] },
];
/** Snap, burning body, sub drop and rumble. `size` 1 is a fighter. */
const blast = (size: number, at = 0): Layer[] => {
  const life = 0.5 * size;
  const deep = size ** -0.4;
  return [
    { wave: 'hiss', at, high: 1400, amp: [0.8, 0.012, 0.28, 0.08, 0] },
    { wave: 'roar', at, low: [5000, life * 0.3, 1300, life, 300], high: 45, amp: [2.2, life * 0.15, 1.4, life * 1.2, 0] },
    { wave: 'hiss', at, low: [2600, life * 0.3, 700, life, 220], amp: [0.6, life * 0.15, 0.4, life, 0] },
    { wave: 'triangle', at, hz: [230, 0.03, 130, 0.12, 66], amp: [0.8, 0.2, 0] },
    { wave: [1, 0.35, 0.15], at, hz: [112 * deep, 0.07, 68 * deep, life * 1.1, 36], amp: [0.8, life * 0.35, 0.5, life * 1.2, 0] },
    { wave: 'roar', at: at + 0.02, low: [420, life * 2, 110], high: 35, amp: [0, 0.1, 0.8 * size ** 0.4, life * 2.2, 0] },
  ];
};

export const EFFECTS: Record<Sfx, Effect> = {
  // Guns
  pulse: {
    seconds: 0.22, level: -26, takes: 4, drive: 1.3, space: 0.05,
    layers: [
      { wave: 'hiss', band: 6000, q: 0.7, amp: [0.7, 0.004, 0.22, 0.025, 0] },
      { wave: [1, 0.35, 0.2, 0.1], hz: [1700, 0.025, 980, 0.07, 480, 0.15, 230], low: [6000, 0.1, 1500], amp: [0.8, 0.04, 0.55, 0.16, 0] },
      { wave: 'sawtooth', hz: [850, 0.025, 490, 0.07, 240, 0.15, 115], low: [2200, 0.1, 500], q: 3, amp: [0.45, 0.12, 0] },
      { wave: 'sine', hz: [310, 0.03, 170, 0.09, 122], amp: [0.9, 0.03, 0.5, 0.1, 0] },
      { wave: 'hiss', band: [1500, 0.15, 500], amp: [0, 0.01, 0.4, 0.2, 0] },
    ],
  },
  scatter: {
    seconds: 0.38, level: -17, takes: 3, drive: 1.6, space: 0.14, duck: 0.08,
    layers: [
      { wave: 'hiss', high: 1500, amp: [0.9, 0.01, 0.4, 0.07, 0] },
      { wave: 'hiss', low: [6000, 0.06, 1800, 0.3, 400], amp: [0.8, 0.05, 0.45, 0.32, 0] },
      { wave: 'roar', low: [2600, 0.3, 300], high: 50, amp: [2.2, 0.06, 1.2, 0.34, 0] },
      { wave: [1, 0.3, 0.15], hz: [190, 0.04, 92, 0.2, 56], amp: [0.9, 0.08, 0.5, 0.28, 0] },
      { wave: 'triangle', hz: [1500, 0.03, 500, 0.12, 180], stack: [1, 1.31, 0.77], amp: [0.3, 0.12, 0] },
      { wave: 'square', at: 0.2, hz: 420, stack: [1, 1.47, 2.09], band: 1900, amp: [0.3, 0.04, 0] },
      { wave: 'square', at: 0.28, hz: 330, stack: [1, 1.47, 2.09], band: 1400, amp: [0.35, 0.05, 0] },
    ],
  },
  railCharge: {
    seconds: 0.8, level: -24, drive: 1.2, space: 0.1,
    layers: [
      { wave: 'sawtooth', hz: [D2, 0.7, A4], stack: [1, 1.005, 1.5], low: [300, 0.7, 4600], q: 7, amp: [0, 0.5, 0.45, 0.7, 0.8, 0.77, 0] },
      { wave: 'sine', hz: [A4, 0.7, A6], am: [[8, 0.7, 38], 0.8], amp: [0, 0.7, 0.4, 0.76, 0] },
      { wave: 'hiss', band: [500, 0.7, 5000], q: 3, amp: [0, 0.7, 0.7, 0.76, 0] },
    ],
  },
  rail: {
    seconds: 1.3, level: -14.5, takes: 2, drive: 1.8, space: 0.35, duck: 0.25,
    layers: [
      { wave: 'hiss', high: 1200, amp: [1.2, 0.01, 0.45, 0.06, 0] },
      { wave: 'sawtooth', hz: [6000, 0.04, 1400, 0.14, 260, 0.45, 90], stack: [1, 1.01], low: [9000, 0.12, 2200, 0.45, 400], amp: [0.8, 0.08, 0.5, 0.45, 0] },
      { wave: 'roar', low: [3000, 0.5, 300], high: 50, amp: [1.6, 0.1, 0.8, 0.6, 0] },
      { wave: [1, 0.35, 0.15], hz: [170, 0.05, 80, 0.4, 44], amp: [0.8, 0.12, 0.5, 0.5, 0] },
      { wave: 'sine', hz: D5, stack: [1, 1.5, 2.76, 4.1], amp: [0.16, 1.25, 0] },
      { wave: 'hiss', band: [3200, 0.8, 500], q: 1.5, amp: [0, 0.02, 0.6, 1.1, 0] },
    ],
  },
  lockOn: {
    seconds: 0.18, level: -30, tuned: true, space: 0.1,
    layers: [
      { wave: 'triangle', hz: D6, amp: [0.8, 0.03, 0.5, 0.045, 0] },
      { wave: 'triangle', hz: A6, at: 0.05, amp: [0.8, 0.03, 0.5, 0.12, 0] },
    ],
  },
  missile: {
    seconds: 0.76, level: -21, takes: 3, drive: 1.4, space: 0.15,
    layers: [
      { wave: 'sine', hz: [190, 0.08, 74], amp: [1, 0.15, 0] },
      { wave: 'hiss', band: [500, 0.12, 2100, 0.7, 450], amp: [0, 0.05, 1.3, 0.25, 0.8, 0.8, 0] },
      { wave: 'roar', low: [1500, 0.7, 400], high: 70, amp: [0, 0.03, 1.5, 0.8, 0] },
      { wave: 'sawtooth', hz: [90, 0.1, 165, 0.7, 74], stack: [1, 1.01], low: [900, 0.7, 250], amp: [0, 0.04, 0.4, 0.7, 0] },
    ],
  },

  // Impacts
  hit: {
    seconds: 0.06, level: -33, takes: 4, space: 0.02,
    layers: [
      { wave: 'hiss', band: 5000, q: 1.2, amp: [1, 0.004, 0.35, 0.02, 0] },
      { wave: 'sine', hz: [4400, 0.02, 3900], stack: [1, 1.47], amp: [0.35, 0.05, 0] },
      { wave: 'triangle', hz: [1900, 0.01, 1200], amp: [0.5, 0.025, 0] },
    ],
  },
  shielded: {
    seconds: 0.3, level: -28, takes: 3, space: 0.14,
    layers: [
      { wave: 'sine', hz: [520, 0.2, 360], fm: [[730, 0.2, 510], [900, 0.25, 50]], low: 3000, amp: [1, 0.05, 0.5, 0.28, 0] },
      { wave: 'sine', hz: [1040, 0.2, 740], amp: [0.3, 0.2, 0] },
    ],
  },
  rockHit: {
    seconds: 0.14, level: -28, takes: 4, drive: 1.3, space: 0.06,
    layers: [
      { wave: 'hiss', band: [1900, 0.05, 900], q: 0.9, amp: [1.2, 0.01, 0.4, 0.07, 0] },
      { wave: 'triangle', hz: [420, 0.02, 190], amp: [0.8, 0.06, 0] },
      { wave: 'roar', low: 900, high: 120, amp: [1.6, 0.09, 0] },
      { wave: 'crackle', high: 900, amp: [0.6, 0.13, 0] },
    ],
  },
  rockBreak: {
    seconds: 0.8, level: -19, takes: 3, drive: 1.4, space: 0.22,
    layers: [
      { wave: 'hiss', band: 1700, amp: [1.6, 0.025, 0] },
      { wave: 'roar', low: [2600, 0.4, 500], high: 55, amp: [2.2, 0.06, 1.1, 0.55, 0] },
      { wave: [1, 0.3], hz: [165, 0.06, 74, 0.3, 50], amp: [0.8, 0.1, 0.4, 0.35, 0] },
      { wave: 'crackle', low: [3000, 1, 1000], high: 300, amp: [1.8, 0.3, 1.3, 0.98, 0] },
      ...[[0.08, 900], [0.17, 1300], [0.29, 720], [0.44, 1050]].map(([at, hz]): Layer => ({ wave: 'triangle', at: at!, hz: [hz!, 0.03, hz! * 0.5], amp: [0.35, 0.06, 0] })),
    ],
  },
  crystalBreak: {
    seconds: 0.76, level: -20, takes: 3, wide: true, space: 0.4,
    layers: [
      { wave: 'hiss', high: 2500, amp: [0.8, 0.015, 0.15, 0.1, 0] },
      { wave: 'roar', low: [1800, 0.2, 400], high: 80, amp: [1.6, 0.2, 0] },
      { wave: 'sine', hz: [270, 0.05, 110], amp: [0.9, 0.16, 0] },
      { wave: 'crackle', high: 4200, amp: [1.6, 0.7, 0] },
      ...[[0, 1397], [0.013, 2093], [0.021, 1661], [0.05, 4186], [0.066, 1976], [0.11, 5274], [0.13, 1760], [0.19, 4699], [0.27, 2217], [0.36, 5588]].map(
        ([at, hz], i): Layer => ({ wave: 'sine', at: at!, hz: hz!, stack: [1, 1.006], pan: Math.sin(i * 2.4) * 0.8, amp: [0.2 - i * 0.01, 0.6 - i * 0.03, 0] }),
      ),
    ],
  },

  // Explosions
  boomSmall: { seconds: 0.76, level: -18.5, takes: 4, drive: 1.2, wide: true, space: 0.22, duck: 0.06, layers: [...blast(0.6), ...embers(0.9, 0.85)] },
  boomMedium: { seconds: 1.26, level: -15, takes: 4, drive: 1.4, wide: true, space: 0.26, duck: 0.16, layers: [...blast(1.1), ...embers(1.1, 1.4)] },
  boomLarge: { seconds: 2.24, level: -12, takes: 3, drive: 1.6, wide: true, space: 0.32, duck: 0.35, layers: [...blast(2), ...embers(1.4, 2.5)] },
  boomBoss: {
    seconds: 4.5, level: -10.5, drive: 1.8, wide: true, space: 0.4, duck: 0.6,
    layers: [...blast(1.2), ...blast(1, 0.24), ...blast(1.4, 0.45), ...blast(3.4, 0.7), ...embers(1.6, 4.4), ...iron(D3, 0.02, 0.5, 1.6), ...iron(98, 0.72, 0.7, 2.6)],
  },

  // The player
  hurtShield: {
    seconds: 0.6, level: -18, takes: 3, drive: 1.4, space: 0.18, duck: 0.12,
    layers: [
      { wave: 'sawtooth', hz: [900, 0.25, 140], fm: [[90, 0.3, 30], [420, 0.3, 60]], low: [5200, 0.3, 700], amp: [0.8, 0.06, 0.5, 0.4, 0] },
      { wave: 'sine', hz: A5, stack: [1, 1.5, 2.51], amp: [0.22, 0.5, 0] },
      { wave: 'sine', hz: [160, 0.1, 68], amp: [1, 0.22, 0] },
      { wave: 'crackle', high: 2200, amp: [1.4, 0.5, 0] },
    ],
  },
  hurtHull: {
    seconds: 0.85, level: -14, takes: 3, drive: 2.2, space: 0.2, duck: 0.3,
    layers: [
      { wave: 'hiss', band: [1500, 0.15, 500], q: 0.7, amp: [1.8, 0.04, 0.9, 0.3, 0] },
      { wave: 'roar', low: [3000, 0.4, 300], high: 50, amp: [2, 0.08, 1.1, 0.5, 0] },
      { wave: 'square', hz: 173, stack: [1, 1.41, 1.93, 2.76, 3.4], low: [3600, 0.4, 600], amp: [0.32, 0.1, 0.2, 0.8, 0] },
      { wave: 'sine', hz: [140, 0.06, 64, 0.3, 44], amp: [1, 0.1, 0.5, 0.4, 0] },
      { wave: 'crackle', band: 2400, q: 0.6, amp: [2, 0.7, 0] },
    ],
  },
  shieldDown: {
    seconds: 1, level: -17.5, drive: 1.5, space: 0.25, duck: 0.2,
    layers: [
      { wave: 'hiss', high: 2500, amp: [0.8, 0.02, 0.12, 0.14, 0] },
      { wave: 'sawtooth', hz: [A5, 0.15, 520, 0.9, 60], stack: [1, 1.01, 0.5], low: [4200, 0.9, 180], q: 6, am: [[24, 0.9, 7], 0.6], amp: [0.6, 0.5, 0.45, 0.95, 0] },
      { wave: 'sine', hz: [2093, 0.5, 1400], stack: [1, 1.33, 1.71], amp: [0.16, 0.5, 0] },
      { wave: 'sine', hz: [130, 0.9, 44], amp: [0.6, 0.9, 0] },
    ],
  },
  shieldBack: {
    seconds: 1.1, level: -24, tuned: true, space: 0.3,
    layers: [
      ...[D4, A4, D5].map((hz, i): Layer => ({ wave: 'triangle', at: i * 0.09, hz, stack: [1, 2.003], amp: [0, 0.06, 0.35, 0.85, 0] })),
      { wave: 'hiss', band: [900, 0.5, 5000], amp: [0, 0.35, 0.3, 0.9, 0] },
    ],
  },
  death: {
    seconds: 4, level: -11.5, drive: 1.6, wide: true, space: 0.45, duck: 0.8,
    layers: [
      ...blast(2.4),
      ...embers(1.4, 3.2),
      { wave: 'sawtooth', hz: [A4, 0.4, 330, 3, 32], stack: [1, 1.06, 1.5], low: [4200, 2.6, 130], q: 4, amp: [0.3, 2, 0.24, 3.8, 0] },
      ...iron(D3, 0.05, 0.6, 2),
    ],
  },
  bump: {
    seconds: 0.35, level: -22, takes: 3, drive: 1.4, space: 0.1,
    layers: [
      { wave: 'sine', hz: [155, 0.05, 76], amp: [1.1, 0.16, 0] },
      { wave: 'roar', low: 700, high: 90, amp: [1.6, 0.18, 0] },
      { wave: 'hiss', band: [1200, 0.25, 450], q: 1.6, amp: [0.8, 0.03, 0.4, 0.3, 0] },
      { wave: 'triangle', hz: 210, stack: [1, 1.6, 2.3], amp: [0.22, 0.3, 0] },
    ],
  },

  // Gadgets
  blink: {
    seconds: 0.5, level: -21, takes: 2, space: 0.22,
    layers: [
      { wave: 'hiss', band: [700, 0.09, 4600, 0.32, 1300], q: 1.6, amp: [0, 0.07, 1.4, 0.15, 0.5, 0.42, 0] },
      { wave: 'sine', hz: [D3, 0.1, D6, 0.2, 1500], amp: [0, 0.06, 0.4, 0.2, 0] },
      { wave: 'sine', at: 0.08, hz: [210, 0.25, 56], amp: [0.9, 0.3, 0] },
    ],
  },
  boost: {
    seconds: 1.05, level: -20, drive: 1.4, space: 0.15,
    layers: [
      { wave: [1, 0.3], hz: [70, 0.1, 128, 0.6, 62], amp: [0.8, 0.2, 0.4, 0.6, 0] },
      { wave: 'roar', low: [500, 0.15, 3000, 0.95, 500], high: 70, amp: [0, 0.05, 2.2, 0.3, 1.4, 1, 0] },
      { wave: 'hiss', low: [600, 0.15, 5000, 0.95, 900], amp: [0, 0.08, 0.4, 0.3, 0.25, 1, 0] },
      { wave: 'sawtooth', hz: [A2, 0.4, 330, 0.9, D4], stack: [1, 1.01], low: [700, 0.3, 2400, 0.9, 500], amp: [0, 0.1, 0.3, 1, 0] },
    ],
  },
  talonGrab: {
    seconds: 0.55, level: -21, takes: 2, drive: 1.3, space: 0.15,
    layers: [
      { wave: 'triangle', hz: [180, 0.12, 520, 0.2, A4], fm: [22, 40], amp: [0, 0.03, 0.8, 0.26, 0] },
      { wave: 'sine', at: 0.13, hz: [180, 0.04, 80], amp: [1.2, 0.15, 0] },
      ...iron(D4, 0.13, 0.6, 0.35),
    ],
  },
  talonThrow: {
    seconds: 0.6, level: -18.5, takes: 2, drive: 1.6, space: 0.18, duck: 0.08,
    layers: [
      { wave: 'hiss', band: [2800, 0.2, 500], q: 0.8, amp: [1.3, 0.04, 0.8, 0.5, 0] },
      { wave: 'roar', low: [2000, 0.4, 250], high: 60, amp: [1.8, 0.1, 1.2, 0.5, 0] },
      { wave: [1, 0.3], hz: [260, 0.07, 98, 0.4, 52], amp: [1, 0.12, 0.6, 0.45, 0] },
      { wave: 'sawtooth', hz: [700, 0.06, 220, 0.3, A2], low: [3200, 0.3, 400], amp: [0.45, 0.35, 0] },
    ],
  },
  hushIn: {
    seconds: 1.6, level: -18, drive: 1.3, space: 0.4,
    layers: [
      { wave: 'sawtooth', hz: [D4, 0.2, 262, 1.3, D2], stack: [1, 1.5, 2, 2.01], low: [3400, 1.2, 150], amp: [0.4, 0.7, 0.35, 1.5, 0] },
      { wave: 'sine', hz: [A2, 1, 41], amp: [0, 0.1, 0.8, 1.5, 0] },
      { wave: 'hiss', band: [3800, 1.1, 200], amp: [0.6, 1.4, 0] },
    ],
  },
  hushOut: {
    seconds: 1, level: -20, drive: 1.3, space: 0.3,
    layers: [
      { wave: 'sawtooth', hz: [D2, 0.65, D4], stack: [1, 1.5, 2, 2.01], low: [150, 0.65, 3600], amp: [0.1, 0.55, 0.5, 0.95, 0] },
      { wave: 'hiss', band: [250, 0.65, 4600], amp: [0, 0.55, 0.8, 0.8, 0] },
    ],
  },
  shriek: {
    seconds: 1.34, level: -14.5, drive: 1.6, wide: true, space: 0.4, duck: 0.4,
    layers: [
      // A magpie's rattle, blown up to the size of a ship.
      { wave: 'sawtooth', hz: [700, 0.09, 1450, 0.4, 1200, 1.2, 420], stack: [1, 1.013], fm: [[31, 1, 19], 90], am: [[26, 1.2, 13], 0.9], band: [1700, 0.9, 900], q: 0.8, amp: [0, 0.05, 1.1, 0.4, 0.8, 1.3, 0] },
      { wave: 'hiss', band: [1200, 0.1, 2600, 1.2, 500], q: 0.7, am: [[26, 1.2, 13], 0.8], amp: [0, 0.06, 1.2, 0.4, 0.7, 1.4, 0] },
      { wave: 'roar', low: [2400, 1.2, 200], high: 50, amp: [2, 0.2, 1.3, 1.4, 0] },
      { wave: 'sine', hz: [100, 0.1, 68, 0.9, 40], amp: [0.7, 0.3, 0.4, 0.9, 0] },
    ],
  },
  singularity: {
    seconds: 2.3, level: -16.5, drive: 1.5, space: 0.4, duck: 0.35,
    layers: [
      { wave: [1, 0.3], hz: [190, 0.3, 68, 2.1, 34], amp: [0, 0.05, 0.9, 2.2, 0] },
      { wave: 'hiss', band: [300, 0.5, 1700, 2.1, 120], q: 2.5, am: [[3, 2, 14], 0.8], amp: [0, 0.4, 2.2, 2.2, 0] },
      { wave: 'triangle', hz: [D4, 2, D2], stack: [1, 1.5, 2.02], amp: [0, 0.2, 0.3, 2.2, 0] },
    ],
  },
  collapse: {
    seconds: 3.1, level: -10.5, drive: 1.8, wide: true, space: 0.45, duck: 0.65,
    layers: [
      { wave: 'hiss', band: [300, 0.07, 3600], amp: [0, 0.07, 1.4, 0.085, 0] },
      ...blast(2.8, 0.08),
      ...embers(1.4, 3.2),
      { wave: 'sine', at: 0.08, hz: [D3, 2.4, D2], stack: [1, 1.5, 2.76], amp: [0.25, 2.8, 0] },
    ],
  },
  ready: { seconds: 0.4, level: -32, drive: 0.3, tuned: true, space: 0.2, layers: [...chime(D5, 0, 0.5, 0.2), ...chime(A5, 0.07, 0.4, 0.3)] },
  denied: {
    seconds: 0.2, level: -28, space: 0.04,
    layers: [
      { wave: 'square', hz: 156, low: 900, amp: [0.8, 0.05, 0.6, 0.065, 0] },
      { wave: 'square', at: 0.09, hz: 117, low: 750, amp: [0.8, 0.07, 0.6, 0.1, 0] },
    ],
  },

  // Shiny things
  shard: { seconds: 0.5, level: -29, drive: 0.3, takes: 3, tuned: true, space: 0.25, layers: chime(D5, 0, 0.6, 0.48) },
  powerup: {
    seconds: 1.1, level: -21, drive: 0.3, tuned: true, space: 0.3,
    layers: [
      ...[D4, A4, D5, A5, D6].flatMap((hz, i) => chime(hz, i * 0.065, 0.4, 0.8)),
      { wave: 'hiss', band: [1200, 0.4, 6000], amp: [0, 0.3, 0.25, 0.9, 0] },
    ],
  },
  relic: {
    seconds: 2.3, level: -18, drive: 0.3, tuned: true, wide: true, space: 0.45, duck: 0.2,
    layers: [
      { wave: 'triangle', hz: D3, stack: [1, 1.5, 2, 2.004], amp: [0, 0.02, 0.35, 2.2, 0] },
      ...[D4, A4, D5, A5, D6].flatMap((hz, i) => chime(hz, 0.02 + i * 0.1, 0.42 - i * 0.04, 1.7)),
      { wave: 'crackle', high: 5000, amp: [0, 0.5, 0.4, 2.1, 0] },
    ],
  },

  // The Keepers
  foeBolt: {
    seconds: 0.26, level: -27, takes: 4, drive: 1.4, space: 0.1,
    layers: [
      { wave: 'sawtooth', hz: [760, 0.05, 330, 0.2, 150], stack: [1, 1.06], low: [2400, 0.15, 500], q: 5, amp: [0.6, 0.05, 0.4, 0.24, 0] },
      { wave: 'hiss', band: [2200, 0.08, 900], q: 1.5, amp: [0.8, 0.07, 0] },
      { wave: 'square', hz: 410, stack: [1, 1.41, 2.3], low: 2600, amp: [0.16, 0.1, 0] },
    ],
  },
  foeOrb: {
    seconds: 0.65, level: -24, takes: 3, drive: 1.4, space: 0.2,
    layers: [
      { wave: 'triangle', hz: [95, 0.06, 215, 0.5, 84], stack: [1, 1.06], fm: [27, 34], amp: [0, 0.03, 0.8, 0.6, 0] },
      { wave: 'sawtooth', hz: [190, 0.5, 84], low: [1100, 0.4, 220], q: 5, amp: [0, 0.04, 0.45, 0.6, 0] },
      ...iron(196, 0, 0.35, 0.4),
    ],
  },
  foeAim: {
    seconds: 1.42, level: -22, space: 0.12,
    layers: [
      // Speeds up over the 1.4 seconds before the shot.
      ...[0, 0.27, 0.5, 0.69, 0.84, 0.96, 1.06, 1.14, 1.21, 1.27, 1.33].map((at, i) => beep(880 * 1.045 ** i, at, 0.4 + i * 0.05, 0.045)),
      { wave: 'sawtooth', hz: [440, 1.35, 1240], stack: [1, 1.06], low: 2200, amp: [0, 1.3, 0.2, 1.39, 0] },
    ],
  },
  foeSnipe: {
    seconds: 0.8, level: -18.5, takes: 2, drive: 1.8, space: 0.3, duck: 0.12,
    layers: [
      { wave: 'hiss', high: 1500, amp: [1.3, 0.012, 0.35, 0.07, 0] },
      { wave: 'sawtooth', hz: [2400, 0.05, 500, 0.3, 120], stack: [1, 1.06], low: [6000, 0.25, 600], amp: [0.7, 0.35, 0] },
      { wave: 'roar', low: [2500, 0.3, 300], high: 60, amp: [1.6, 0.35, 0] },
      { wave: 'sine', hz: [140, 0.2, 60], amp: [0.8, 0.3, 0] },
      ...iron(233, 0, 0.45, 0.75),
    ],
  },
  foeArrive: {
    seconds: 1.15, level: -22, takes: 3, drive: 1.4, space: 0.35,
    layers: [
      { wave: 'hiss', band: [250, 0.35, 2400], q: 1.6, amp: [0, 0.35, 1.3, 0.45, 0] },
      { wave: 'sawtooth', hz: [55, 0.35, A2, 1.1, 82], stack: [1, 1.06], low: [300, 0.35, 1600, 1.1, 200], amp: [0, 0.35, 0.35, 0.9, 0] },
      ...iron(207, 0.35, 1.4, 0.75),
    ],
  },
  mineArm: {
    seconds: 0.55, level: -21, space: 0.1,
    layers: [...iron(330, 0, 1, 0.08), ...iron(262, 0.07, 1, 0.1), beep(1480, 0.18, 0.7, 0.05), beep(1480, 0.28, 0.75, 0.05), beep(1480, 0.38, 0.8, 0.13)],
  },
  alarm: {
    seconds: 1, level: -19, space: 0.12, duck: 0.12,
    // A two-tone klaxon that falls by a tritone, three times.
    layers: [0, 0.33, 0.66].flatMap((at): Layer[] => [
      { wave: 'sawtooth', at, hz: 740, stack: [1, 1.012], band: 1500, q: 0.7, amp: [0.7, 0.14, 0.65, 0.16, 0] },
      { wave: 'sawtooth', at: at + 0.16, hz: 523, stack: [1, 1.012], band: 1300, q: 0.7, amp: [0.7, 0.13, 0.65, 0.16, 0] },
    ]),
  },
  whoosh: {
    seconds: 0.9, level: -21, takes: 3, wide: true, space: 0.2,
    layers: [
      { wave: 'hiss', band: [300, 0.32, 1400, 0.85, 220], q: 1.4, amp: [0, 0.32, 2.6, 0.88, 0] },
      { wave: 'roar', low: [300, 0.32, 1200, 0.85, 200], high: 70, amp: [0, 0.33, 1.1, 0.88, 0] },
    ],
  },
  bossRoar: {
    seconds: 2.8, level: -13, takes: 2, drive: 1.8, wide: true, space: 0.45, duck: 0.45,
    layers: [
      // Two moving formants over one throat, like a mouth opening and closing.
      { wave: 'sawtooth', hz: [58, 0.35, 104, 1.3, 78, 2.5, 44], stack: [1, 1.015, 1.5], fm: [[17, 2, 11], 5], am: [[21, 2.4, 12], 0.5], band: [280, 0.4, 720, 1.4, 480, 2.4, 220], q: 2.5, amp: [0, 0.15, 1.6, 1.5, 1.2, 2.7, 0] },
      { wave: 'sawtooth', hz: [58, 0.35, 104, 1.3, 78, 2.5, 44], stack: [2, 2.03], fm: [[17, 2, 11], 9], am: [[21, 2.4, 12], 0.7], band: [700, 0.4, 1900, 1.4, 1100, 2.4, 600], q: 4, amp: [0, 0.2, 1.2, 1.3, 0.8, 2.5, 0] },
      { wave: 'hiss', band: [500, 0.5, 1700, 2.4, 350], q: 0.9, am: [[24, 2.4, 13], 0.8], amp: [0, 0.25, 0.7, 2.6, 0] },
      { wave: 'roar', low: [400, 0.4, 900, 2.4, 200], high: 45, am: [[21, 2.4, 12], 0.5], amp: [0, 0.2, 1.4, 2.7, 0] },
    ],
  },

  // Flow
  bell: {
    seconds: 7, level: -14, drive: 0.6, space: 0.5, duck: 0.25,
    // A church bell's own partials. The minor third above the strike note is what makes it sound like a bell.
    layers: [
      ...([[0.5, 0.5, 9], [1, 0.6, 6.5], [1.19, 0.7, 6], [1.5, 0.25, 3.6], [2, 0.85, 4.6], [2.52, 0.32, 2.4], [3.01, 0.45, 2.2], [4.02, 0.38, 1.6], [5.4, 0.24, 1], [6.8, 0.16, 0.7], [8.3, 0.12, 0.45], [10.2, 0.08, 0.3]] as const).flatMap(([ratio, amp, life]): Layer[] => [
        { wave: 'sine', hz: D3 * ratio, amp: [amp * 0.6, life, 0] },
        { wave: 'sine', hz: D3 * ratio * 1.004, amp: [amp * 0.25, life, 0] },
      ]),
      { wave: 'hiss', band: 1900, q: 0.8, amp: [0.7, 0.04, 0] },
      { wave: 'triangle', hz: [330, 0.03, D3], amp: [0.5, 0.08, 0] },
    ],
  },
  waveClear: {
    seconds: 2.3, level: -18, drive: 0.3, tuned: true, space: 0.4, duck: 0.15,
    layers: [
      { wave: 'triangle', hz: D3, stack: [1, 1.5, 2, 3], amp: [0, 0.02, 0.22, 1.2, 0] },
      ...chime(D5, 0, 0.5, 0.9),
      ...chime(A5, 0.14, 0.5, 0.9),
      ...chime(D6, 0.28, 0.45, 1.9),
      { wave: 'triangle', at: 0.28, hz: D3, stack: [1, 2, 3, 4.01], amp: [0, 0.02, 0.28, 2, 0] },
    ],
  },
  gateOpen: {
    seconds: 3.2, level: -17, tuned: true, drive: 1.3, wide: true, space: 0.5, duck: 0.25,
    layers: [
      { wave: 'roar', low: [120, 1.4, 700, 3, 110], high: 40, amp: [0, 1, 1.4, 3.1, 0] },
      ...[D2, A2, D3, A3, D4, A4].map((hz, i): Layer => ({ wave: 'sawtooth', at: i * 0.17, hz, stack: [1, 1.004], low: [300, 0.5, 1500, 2.2, 250], amp: [0, 0.3, 0.24 - i * 0.02, 2.2, 0] })),
      ...chime(D6, 1.02, 0.25, 1.8),
    ],
  },
  warpIn: {
    seconds: 2.3, level: -15, drive: 1.5, wide: true, space: 0.35, duck: 0.35,
    layers: [
      { wave: 'hiss', band: [200, 1.1, 4600], q: 1.4, amp: [0, 1.08, 1.4, 1.15, 0] },
      { wave: 'sawtooth', hz: [55, 1.1, A4], stack: [1, 1.01, 1.5], low: [200, 1.1, 3600], q: 5, amp: [0, 1.08, 0.4, 1.15, 0] },
      ...blast(1.2, 1.1),
      { wave: 'hiss', at: 1.1, low: [5200, 0.8, 300], amp: [0.7, 1.1, 0] },
    ],
  },
  warpOut: {
    seconds: 1.6, level: -16, drive: 1.4, wide: true, space: 0.35, duck: 0.25,
    layers: [
      { wave: 'roar', low: [4000, 1.2, 200], high: 50, amp: [2, 0.2, 0.9, 1.5, 0] },
      { wave: 'hiss', low: [5200, 1.2, 200], amp: [0.5, 1.4, 0] },
      { wave: 'sawtooth', hz: [A4, 1.3, D2], stack: [1, 1.01, 1.5], low: [3400, 1.3, 240], q: 5, amp: [0.5, 0.9, 0.4, 1.55, 0] },
    ],
  },
  ringPass: {
    seconds: 0.9, level: -20.5, drive: 0.3, tuned: true, wide: true, space: 0.3,
    layers: [
      { wave: 'hiss', band: [900, 0.12, 3200, 0.55, 500], amp: [0, 0.1, 0.8, 0.6, 0] },
      ...chime(D5, 0, 0.5, 0.7),
      ...chime(A5, 0.05, 0.5, 0.8),
    ],
  },
  chainUp: { seconds: 0.4, level: -27, drive: 0.3, tuned: true, space: 0.16, layers: [...chime(A4, 0, 0.5, 0.18), ...chime(D5, 0.07, 0.55, 0.32)] },
  chainLost: {
    seconds: 0.6, level: -27, tuned: true, space: 0.2,
    layers: [
      { wave: 'triangle', hz: A4, low: [1400, 0.2, 500], amp: [0.7, 0.2, 0] },
      { wave: 'triangle', at: 0.13, hz: [D4, 0.4, 285], low: [1000, 0.4, 350], amp: [0.7, 0.45, 0] },
    ],
  },
  upgrade: {
    seconds: 2.3, level: -18.5, drive: 0.3, tuned: true, wide: true, space: 0.4, duck: 0.15,
    layers: [
      { wave: 'sine', hz: [150, 0.05, D2], amp: [0.9, 0.3, 0] },
      { wave: 'sawtooth', hz: D3, stack: [1, 1.5, 2.005, 3], low: [300, 0.6, 2400, 2.1, 300], amp: [0, 0.5, 0.2, 2.2, 0] },
      ...[D4, A4, D5, A5, D6].flatMap((hz, i) => chime(hz, 0.06 + i * 0.075, 0.4 - i * 0.03, 1.3)),
    ],
  },
  uiMove: { seconds: 0.06, level: -34, layers: [{ wave: 'triangle', hz: [A5, 0.015, 660], amp: [0.6, 0.05, 0] }] },
  uiPick: { seconds: 0.45, level: -28, drive: 0.3, tuned: true, layers: [...chime(D5, 0, 0.45, 0.2), ...chime(A5, 0.05, 0.45, 0.38)] },
  uiBack: { seconds: 0.4, level: -29, drive: 0.3, tuned: true, layers: [...chime(A4, 0, 0.5, 0.18), ...chime(D4, 0.06, 0.5, 0.32)] },
};

const around = (value: number, spread: number): number => value * (1 + (Math.random() * 2 - 1) * spread);

/** Copies of an effect that differ a little, so a fast repeat never sounds like one sample stuttering. */
export const variations = ({ takes = 1, tuned, layers }: Effect): Layer[][] =>
  Array.from({ length: takes }, () => {
    const [pitch, pace] = tuned || takes === 1 ? [1, 1] : [around(1, 0.03), around(1, 0.08)];
    return layers.map((layer) => ({ ...layer, amp: scaled(layer.amp, around(1, 0.12)), hz: scaled(layer.hz ?? 0, pitch), at: (layer.at ?? 0) * pace }));
  });

const SECONDS = LOOP_FROM + LOOP + 0.05;

/** Steady sounds. Every speed and pitch is a multiple of 0.5 Hz, so two seconds hold whole cycles and loop cleanly. */
export const LOOPS: Record<Loop, Take & { layers: readonly Layer[] }> = {
  engine: {
    seconds: SECONDS, level: -27,
    layers: [
      { wave: 'sawtooth', hz: 73.5, low: 260, amp: 0.6 },
      { wave: 'triangle', hz: 110.5, low: 500, am: [0.5, 0.4], amp: 0.35 },
      { wave: 'triangle', hz: 147, am: [1, 0.3], amp: 0.25 },
      { wave: 'roar', low: 700, high: 60, amp: 0.8 },
      { wave: 'hiss', band: 1300, q: 0.7, am: [0.5, 0.3], amp: 0.12 },
    ],
  },
  arc: {
    seconds: SECONDS, level: -22, drive: 1.6,
    layers: [
      { wave: 'sawtooth', hz: 110, fm: [37, 28], am: [23, 0.7], low: 3200, high: 120, amp: 0.5 },
      { wave: 'sawtooth', hz: 220.5, fm: [61.5, 60], am: [31, 0.8], low: 4200, high: 300, amp: 0.5 },
      { wave: 'hiss', band: 1500, q: 1, am: [47, 0.9], amp: 0.9 },
      { wave: 'crackle', high: 1100, low: 4200, amp: 1.5 },
    ],
  },
  talon: {
    seconds: SECONDS, level: -26,
    layers: [
      { wave: 'sine', hz: 147, fm: [6, 5], amp: 0.8 },
      { wave: 'sine', hz: 220.5, fm: [6, 7], am: [5.5, 0.4], amp: 0.5 },
      { wave: 'triangle', hz: 294, fm: [6.5, 9], am: [3, 0.5], low: 1500, amp: 0.3 },
      { wave: 'hiss', band: 700, q: 2, am: [5.5, 0.6], amp: 0.4 },
    ],
  },
  beam: {
    seconds: SECONDS, level: -20, drive: 1.6,
    layers: [
      { wave: 'sawtooth', hz: 98, low: 1500, q: 5, am: [12, 0.4], amp: 0.5 },
      { wave: 'sawtooth', hz: 104, low: 1500, q: 5, amp: 0.5 },
      { wave: 'square', hz: 138.5, low: 1100, amp: 0.3 },
      { wave: 'hiss', band: 2600, q: 0.9, am: [12, 0.7], amp: 0.35 },
    ],
  },
  danger: {
    seconds: SECONDS, level: -23, drive: 1.3,
    layers: [
      // A heartbeat, and a thin tritone that breathes with it.
      ...[0.28, 1.28].flatMap((at): Layer[] => [
        { wave: 'sine', at, hz: [105, 0.08, 54], amp: [1.3, 0.2, 0] },
        { wave: 'sine', at: at + 0.22, hz: [90, 0.08, 48], amp: [1, 0.24, 0] },
      ]),
      { wave: 'square', hz: 466, low: 1200, am: [1, 1], amp: 0.07 },
      { wave: 'square', hz: 659, low: 1200, am: [1, 1], amp: 0.06 },
    ],
  },
};
