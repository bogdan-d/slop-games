import { INSTRUMENTS, type Instrument } from './instruments.ts';
import { barsOf, notesAt, semitones, type Part, type Tune } from './notation.ts';
import { TRACKS } from './score.ts';
import type { Track } from './sound.ts';
import { LOOP, LOOP_FROM, type Sample } from './synth.ts';

/** Notes are booked this many seconds early, so slow frames and throttled background tabs cannot starve the music. */
const AHEAD = 1.2;
/** Time constant of the crossfade between tracks. */
const FADE = 0.35;

/** Where a part sits in the room. */
interface Seat {
  in: AudioNode;
  filter?: BiquadFilterNode;
}

interface Player {
  tune: Tune;
  bars: ReturnType<typeof barsOf>;
  /** Faders to the ear and to the chapel. */
  faders: GainNode[];
  /** Held chords pass through here and dip under the kick drum, so the whole room breathes with the beat. */
  pads: GainNode;
  seats: Map<Part, Seat>;
  /** Parts the intensity lets through, chosen afresh on every bar line. */
  active: Part[];
  bar: number;
  step: number;
  /** When the next step sounds. */
  time: number;
}

interface Outputs {
  ctx: BaseAudioContext;
  musicDry: AudioNode;
  musicWet: AudioNode;
  /** Added to the detune of every note, in cents. */
  bend: AudioNode;
}

/** Plays the score from rendered samples, booking notes against the audio clock. */
export class Music {
  private readonly mood: { readonly intensity: number };
  private readonly outputs: Outputs;
  private readonly samples: Record<Instrument, Sample>;
  private player: Player | null = null;

  /** `mood` is read afresh on every bar line. */
  constructor(mood: { readonly intensity: number }, outputs: Outputs, samples: Record<Instrument, Sample>) {
    this.mood = mood;
    this.outputs = outputs;
    this.samples = samples;
  }

  /** Crossfades to the start of a track. */
  play(track: Track | null): void {
    const { ctx, musicDry, musicWet } = this.outputs;
    for (const { gain } of this.player?.faders ?? []) gain.setTargetAtTime(0, ctx.currentTime, FADE);
    this.player = null;
    if (!track) return;
    const tune = TRACKS[track];
    const [near, far] = [musicDry, musicWet].map((bus) => {
      const fader = new GainNode(ctx, { gain: tune.gain ?? 1 });
      fader.connect(bus);
      return fader;
    }) as [GainNode, GainNode];
    const pads = new GainNode(ctx);
    pads.connect(near);
    const seat = ({ use, by, pan = 0, sweep }: Part): Seat => {
      const { held, space } = INSTRUMENTS[use];
      const panner = new StereoPannerNode(ctx, { pan });
      panner.connect(held && by !== 'scale' ? pads : near);
      if (space) panner.connect(new GainNode(ctx, { gain: space })).connect(far);
      if (!sweep) return { in: panner };
      const filter = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: sweep[0], Q: 2 });
      filter.connect(panner);
      return { in: filter, filter };
    };
    this.player = {
      tune, bars: barsOf(tune), faders: [near, far], pads, seats: new Map(tune.parts.map((part) => [part, seat(part)])),
      active: [], bar: 0, step: 0, time: ctx.currentTime + 0.05,
    };
    this.book();
  }

  /** Books every note of the next second or so. Call it a few times a second. Steps that are already late are counted but not played. */
  book(): void {
    const now = this.outputs.ctx.currentTime;
    while (this.player && this.player.time < now + AHEAD) {
      const p = this.player;
      const { tune } = p;
      const bar = p.bars[p.bar]!;
      const length = 60 / tune.bpm / tune.grid;
      const late = p.time < now;
      if (p.step === 0) {
        p.active = tune.parts.filter(({ from = 0, to = 2 }) => this.mood.intensity >= from && this.mood.intensity < to);
        for (const [part, { filter }] of late ? [] : p.seats) {
          if (!filter || !part.sweep) continue;
          const [from, to] = part.sweep;
          filter.frequency.setTargetAtTime(from * (to / from) ** ((bar.index + 1) / bar.count), p.time, length * tune.grid);
        }
      }
      if (!late) {
        for (const part of p.active) {
          for (const { midi, steps, force } of notesAt(part, tune, bar, p.step)) {
            this.sound(part, midi, force, p.time, steps * length, p.seats.get(part)!.in);
            if (part.use === 'kick') p.pads.gain.setTargetAtTime(0.5, p.time, 0.01).setTargetAtTime(1, p.time + 0.06, 0.09);
          }
        }
      }
      const count = tune.beats * tune.grid;
      p.time += length * (1 + (tune.lurch ?? 0) * Math.cos((4 * Math.PI * p.step) / count));
      p.step = (p.step + 1) % count;
      if (p.step === 0) p.bar = (p.bar + 1) % p.bars.length;
      if (p.step === 0 && p.bar === 0 && tune.once) this.player = null;
    }
  }

  /** Moves a playback rate to the nearest note that suits the music, so a rising streak of chimes never clashes with it. */
  fit(rate: number): number {
    const mode = this.player?.tune.mode ?? TRACKS.title.mode;
    const five = mode[2] === 3 ? [0, 2, 3, 4, 6] : [0, 1, 2, 4, 5];
    const wanted = 12 * Math.log2(rate);
    const octave = Math.floor(wanted / 12);
    const notes = [...five, 7].map((step) => semitones(mode, step + 7 * octave));
    // A tie goes up, so a major pentatonic streak keeps climbing in every mode.
    return 2 ** (notes.reduce((best, note) => (Math.abs(note - wanted) <= Math.abs(best - wanted) ? note : best)) / 12);
  }

  private sound(part: Part, midi: number, force: number, time: number, seconds: number, seat: AudioNode): void {
    const { ctx, bend } = this.outputs;
    const voice = INSTRUMENTS[part.use];
    const sample = this.samples[part.use];
    const nearest = voice.notes.reduce((best, note, i) => (Math.abs(note - midi) < Math.abs(voice.notes[best]! - midi) ? i : best), 0);
    const start = nearest * sample.seconds;
    const source = new AudioBufferSourceNode(ctx, {
      buffer: sample.buffer,
      playbackRate: 2 ** ((midi - voice.notes[nearest]!) / 12),
      loop: voice.held ?? false,
      loopStart: start + LOOP_FROM,
      loopEnd: start + LOOP_FROM + LOOP,
    });
    if (source.detune) bend.connect(source.detune);
    const level = sample.gain * part.gain * force * (0.94 + Math.random() * 0.06);
    const gain = new GainNode(ctx, { gain: voice.attack ? 0 : level });
    if (voice.attack) gain.gain.setValueAtTime(0, time).linearRampToValueAtTime(level, time + voice.attack);
    source.connect(gain).connect(seat);
    if (voice.held) source.start(time, start);
    else source.start(time, start, sample.seconds);
    if (voice.release) {
      gain.gain.setTargetAtTime(0, Math.max(time + seconds, time + (voice.attack ?? 0)), voice.release / 3);
      source.stop(time + seconds + voice.release * 1.5);
    }
  }
}
