/** A value that moves: where it starts, then pairs of time and value. `[900, 0.05, 200]` falls from 900 to 200 in 50 ms. */
export type Curve = number | readonly number[];

/** One strand of a sound: a source, its filters and its loudness. */
export interface Layer {
  /** Oscillator shape, strengths of its harmonics, or noise: bright hiss, low roar, sparse crackle. */
  wave: OscillatorType | readonly number[] | 'hiss' | 'roar' | 'crackle';
  /** Loudness. It rises in a straight line and dies away exponentially. Unless it ends at 0 it holds until the take ends. */
  amp: Curve;
  /** Pitch in Hz. */
  hz?: Curve;
  /** One oscillator for each of these multiples of the pitch. */
  stack?: readonly number[];
  /** Seconds before it starts. */
  at?: number;
  /** Frequency modulation: speed and depth, both in Hz. */
  fm?: readonly [hz: Curve, depth: Curve];
  /** Tremolo: speed in Hz, depth 0 to 1. */
  am?: readonly [hz: Curve, depth: number];
  /** Low-pass, high-pass and band-pass cutoffs in Hz. */
  low?: Curve;
  high?: Curve;
  band?: Curve;
  /** Filter resonance: dB for low and high, sharpness for band. */
  q?: number;
  /** -1 left to 1 right, in a wide take. */
  pan?: number;
}

export interface Take {
  /** Length of one take. */
  seconds: number;
  /** dB of the loudest 0.4 s, so every sound states its place in the mix. */
  level: number;
  /** Saturation. Below 0.3 is clean, above 2 is thick. */
  drive?: number;
  /** Stereo, for sounds that should surround you. */
  wide?: true;
}

export interface Sample {
  buffer: AudioBuffer;
  /** The buffer holds several takes in a row, each this long. */
  seconds: number;
  gain: number;
}

/** The shared pitch control would otherwise keep every finished note and effect alive in Firefox. */
export function connectBend(source: AudioBufferSourceNode, bend: AudioNode): void {
  const { detune } = source;
  if (!detune) return; // Without sample detuning, slow motion only muffles.
  bend.connect(detune);
  // Chromium can report the end of a scheduled stop twice.
  source.addEventListener('ended', () => {
    bend.disconnect(detune);
    source.disconnect();
  }, { once: true });
}

/** Everything that hisses or beats repeats after this long, so any two seconds of a steady sound loop without a seam. */
export const LOOP = 2;
/** Attack and filters have settled by now. */
export const LOOP_FROM = 0.25;

const HEADROOM = 8;
const tanh = Float32Array.from({ length: 4097 }, (_, i) => Math.tanh((i / 2048 - 1) * HEADROOM));

export const scaled = (curve: Curve, by: number): Curve => (typeof curve === 'number' ? curve * by : curve.map((v, i) => (i % 2 ? v : v * by)));

/** Moves a setting along a curve. Pitches and filters glide evenly to the ear; loudness rises in a straight line. */
function follow(param: AudioParam, curve: Curve, at: number, straight = false): void {
  const points = typeof curve === 'number' ? [curve] : curve;
  param.setValueAtTime(points[0]!, at);
  for (let i = 1; i < points.length; i += 2) {
    const [time, value] = [at + points[i]!, points[i + 1]!];
    if (straight && value > points[i - 1]!) param.linearRampToValueAtTime(value, time);
    else param.exponentialRampToValueAtTime(Math.max(value, 0.001), time);
  }
}

/** RMS of the loudest 0.4 s in any take, hearing deep bass as weakly as an ear does. Plain loops, because this reads ten million samples. */
function loudness(buffer: AudioBuffer, seconds: number): number {
  const hop = buffer.sampleRate / 100;
  const blocks = new Float64Array(Math.ceil(buffer.length / hop));
  const deepening = (2 * Math.PI * 65) / buffer.sampleRate;
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    let deep = 0;
    for (let i = 0; i < data.length; i++) {
      deep += (data[i]! - deep) * deepening;
      blocks[Math.floor(i / hop)]! += (data[i]! - deep) ** 2;
    }
  }
  const take = Math.round(seconds * 100);
  let most = 0;
  for (let i = 0; i < blocks.length; i++) {
    let sum = 0;
    for (let j = i; j < i + 40 && j < (Math.floor(i / take) + 1) * take && j < blocks.length; j++) sum += blocks[j]!;
    most = Math.max(most, sum);
  }
  return Math.sqrt(most / (40 * hop));
}

/** Impulse response of the chapel everything plays in: a few early echoes, then a dense tail that darkens as it fades. */
export function chapel(rate: number, seconds = 2.6): AudioBuffer {
  const buffer = new AudioBuffer({ length: seconds * rate, numberOfChannels: 2, sampleRate: rate });
  for (const channel of [0, 1]) {
    const data = buffer.getChannelData(channel);
    for (const ms of [13, 19, 29, 37, 47, 61]) data[Math.round((ms + channel * 3.1) * 0.001 * rate)] = (Math.random() < 0.5 ? -1 : 1) * (9 / Math.sqrt(ms));
    let [dark, rumble] = [0, 0];
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      const hiss = data[i]! + (Math.random() * 2 - 1) * Math.min(1, t / 0.03) * Math.exp((-6.9 * t) / seconds);
      dark += (hiss - dark) * Math.min(1, (2 * Math.PI * (700 + 5500 * Math.exp(-t / 0.5))) / rate);
      rumble += (dark - rumble) * ((2 * Math.PI * 220) / rate);
      data[i] = dark - rumble;
    }
  }
  return buffer;
}

/** Sets up the noise tape for a sample rate and returns the function that turns layers into a sample. */
export function studio(rate: number): (takes: readonly (readonly Layer[])[], options: Take) => Promise<Sample> {
  const tape = (record: (track: Float32Array) => void): AudioBuffer => {
    const buffer = new AudioBuffer({ length: LOOP * rate, numberOfChannels: 2, sampleRate: rate });
    for (const channel of [0, 1]) record(buffer.getChannelData(channel));
    return buffer;
  };
  const white = (): number => Math.random() * 2 - 1;
  const noise = {
    hiss: tape((track) => track.forEach((_, i) => (track[i] = white()))),
    // Falls 6 dB an octave above 60 Hz, like thunder. The second pass closes the loop.
    roar: tape((track) => {
      track.forEach((_, i) => (track[i] = white() * 11));
      const source = track.slice();
      let drift = 0;
      for (let pass = 0; pass < 2; pass++) source.forEach((v, i) => (track[i] = drift += (v - drift) * ((2 * Math.PI * 60) / rate)));
    }),
    // About 70 sparks a second, most of them small.
    crackle: tape((track) => {
      let spark = 0;
      track.forEach((_, i) => {
        spark = Math.random() < 70 / rate ? Math.random() ** 2 * 3 : spark * (1 - 260 / rate);
        track[i] = spark * white();
      });
    }),
  };

  function add(ctx: OfflineAudioContext, layer: Layer, start: number, end: number, out: AudioNode): void {
    const { wave, amp, hz = 440, stack = [1], at = 0, fm, am, q = 1, pan } = layer;
    const from = start + at;
    const points = typeof amp === 'number' ? [amp] : amp;
    const holds = points.at(-1)! > 0;
    const until = holds ? end : Math.min(end, from + points.at(-2)! + 0.015);

    // Built from the output back to the source.
    const gain = new GainNode(ctx, { gain: 0 });
    follow(gain.gain, [0, 0.001, ...points], from, true);
    if (!holds) gain.gain.linearRampToValueAtTime(0, until);
    if (pan) gain.connect(new StereoPannerNode(ctx, { pan })).connect(out);
    else gain.connect(out);
    let head: AudioNode = gain;
    for (const [type, cutoff] of [['lowpass', layer.low], ['highpass', layer.high], ['bandpass', layer.band]] as const) {
      if (cutoff === undefined) continue;
      const filter = new BiquadFilterNode(ctx, { type, Q: q });
      follow(filter.frequency, cutoff, from);
      filter.connect(head);
      head = filter;
    }
    const play = (source: AudioScheduledSourceNode, to: AudioNode): void => {
      source.connect(to);
      source.start(from);
      source.stop(until);
    };
    const wobble = (speed: Curve, depth: Curve, to: AudioParam): void => {
      const amount = new GainNode(ctx, { gain: 0 });
      follow(amount.gain, depth, from);
      amount.connect(to);
      const lfo = new OscillatorNode(ctx);
      follow(lfo.frequency, speed, from);
      play(lfo, amount);
    };
    if (am) {
      const dip = new GainNode(ctx, { gain: 1 - am[1] / 2 });
      wobble(am[0], am[1] / 2, dip.gain);
      dip.connect(head);
      head = dip;
    }

    if (wave === 'hiss' || wave === 'roar' || wave === 'crackle') {
      const source = new AudioBufferSourceNode(ctx, { buffer: noise[wave], loop: true });
      source.connect(head);
      source.start(from, Math.random() * LOOP);
      source.stop(until);
      return;
    }
    for (const ratio of stack) {
      const osc = new OscillatorNode(ctx, typeof wave === 'string' ? { type: wave } : { periodicWave: new PeriodicWave(ctx, { imag: [0, ...wave] }) });
      follow(osc.frequency, scaled(hz, ratio), from);
      if (fm) wobble(fm[0], fm[1], osc.frequency);
      play(osc, head);
    }
  }

  return async (takes, { seconds, level, drive = 1, wide }) => {
    const ctx = new OfflineAudioContext(wide ? 2 : 1, Math.ceil(takes.length * seconds * rate), rate);
    // The channel count is fixed because Chromium drops a block of sound whenever a bus changes between mono and stereo.
    const input = new GainNode(ctx, { gain: drive / HEADROOM, channelCount: wide ? 2 : 1, channelCountMode: 'explicit' });
    const fade = new GainNode(ctx);
    input
      .connect(new WaveShaperNode(ctx, { curve: tanh }))
      .connect(new BiquadFilterNode(ctx, { type: 'highpass', frequency: 24, Q: -3 }))
      .connect(fade)
      .connect(ctx.destination);
    takes.forEach((layers, i) => {
      const end = (i + 1) * seconds;
      for (const layer of layers) add(ctx, layer, i * seconds, end, input);
      fade.gain.setValueAtTime(1, i * seconds);
      fade.gain.setValueAtTime(1, end - 0.01);
      fade.gain.linearRampToValueAtTime(0, end - 0.0005);
    });
    const buffer = await ctx.startRendering();
    return { buffer, seconds, gain: 10 ** (level / 20) / loudness(buffer, seconds) };
  };
}
