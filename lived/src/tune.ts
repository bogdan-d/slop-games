// The lullaby. Pitch and rhythm are both palindromes, so it is the one thing in the game
// that sounds the same whichever way time is running.
const HALF = [[64, 1], [69, 2], [71, 3], [72, 1], [71, 2], [67, 3], [69, 1], [76, 2]] as const
const MIDDLE = [74, 3] as const

export const NOTES = [...HALF, MIDDLE, ...HALF.toReversed()].map(([pitch, beats]) => ({ pitch, beats }))
/** Seconds per beat when hummed. */
export const BEAT = 0.21
/** Ava sings the first nine; the answer is the rest. */
export const ANSWER = 9

export const hertz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12)

/** Harmony, one chord to a bar, and a palindrome too. */
const A = [45, 52, 57, 60], E = [40, 52, 55, 59], C = [48, 55, 60, 64], F = [41, 53, 57, 60], G = [43, 50, 55, 59]
export const CHORDS = [A, E, C, E, F, G, F, E, C, E, A]
