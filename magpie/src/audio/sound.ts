import { EFFECTS, LOOPS, variations } from './effects.ts';
import { INSTRUMENTS, notesOf } from './instruments.ts';
import { Music } from './music.ts';
import { chapel, LOOP, LOOP_FROM, studio, type Sample } from './synth.ts';

export type Sfx =
  // guns
  | 'pulse' | 'scatter' | 'railCharge' | 'rail' | 'lockOn' | 'missile'
  // impacts
  | 'hit' | 'shielded' | 'rockHit' | 'rockBreak' | 'crystalBreak'
  // explosions
  | 'boomSmall' | 'boomMedium' | 'boomLarge' | 'boomBoss'
  // player
  | 'hurtShield' | 'hurtHull' | 'shieldDown' | 'shieldBack' | 'death' | 'bump'
  // gadgets
  | 'blink' | 'boost' | 'talonGrab' | 'talonThrow' | 'hushIn' | 'hushOut' | 'shriek' | 'singularity' | 'collapse' | 'ready' | 'denied'
  // shiny things
  | 'shard' | 'powerup' | 'relic'
  // keepers
  | 'foeBolt' | 'foeOrb' | 'foeAim' | 'foeSnipe' | 'foeArrive' | 'mineArm' | 'alarm' | 'whoosh' | 'bossRoar'
  // flow
  | 'bell' | 'waveClear' | 'gateOpen' | 'warpIn' | 'warpOut' | 'ringPass' | 'chainUp' | 'chainLost' | 'upgrade' | 'uiMove' | 'uiPick' | 'uiBack';
export type Loop = 'engine' | 'arc' | 'talon' | 'beam' | 'danger';
export type Track = 'title' | 'sorrow' | 'mirth' | 'funeral' | 'birth' | 'heaven' | 'hell' | 'devil' | 'warp' | 'victory' | 'defeat';

/** Fixed, so everything can be rendered before the browser allows any sound. */
const RATE = 48000;
/** Effects that may sound at once. */
const VOICES = 32;
/** Identical sounds closer together than this, in seconds, become one. */
const APART = 0.03;
/** The limiter holds everything under this many dB. */
const CEILING = -2.5;

/** Chromium drops a block of sound when a bus changes between mono and stereo, so every bus is always stereo. */
const STEREO = { channelCount: 2, channelCountMode: 'explicit' } as const;

/** Straight up to 0.8, then bends over so that nothing passes 0.98. The input is halved, so it takes peaks up to 2. */
const SOFT_CLIP = Float32Array.from({ length: 4097 }, (_, i) => {
  const x = i / 1024 - 2;
  return Math.abs(x) < 0.8 ? x : Math.sign(x) * (0.8 + 0.18 * Math.tanh((Math.abs(x) - 0.8) / 0.18));
});

/** The buses, the chapel and the limiter. Dry inputs go straight to the ear, wet ones through the chapel. */
function mixer(ctx: AudioContext, room: AudioBuffer) {
  const bus = (gain = 1): GainNode => new GainNode(ctx, { ...STEREO, gain });
  const [effectsDry, effectsWet, musicDry, musicWet, duck, master] = [bus(), bus(), bus(), bus(), bus(), bus()];
  const ratio = 20;
  const limiter = new DynamicsCompressorNode(ctx, { threshold: CEILING, knee: 0, ratio, attack: 0.001, release: 0.15 });
  // Browsers add make-up gain after a compressor: 60% of what it takes off a full-scale signal. This takes it back,
  // and halves the result for the soft clip.
  const trim = bus(0.5 * 10 ** ((0.6 * CEILING * (1 - 1 / ratio)) / 20));
  const muffle = new BiquadFilterNode(ctx, { ...STEREO, type: 'lowpass', frequency: 20000, Q: -3 });
  muffle.connect(limiter).connect(trim).connect(master).connect(new WaveShaperNode(ctx, { curve: SOFT_CLIP })).connect(ctx.destination);

  const hall = bus();
  hall.connect(new ConvolverNode(ctx, { buffer: room })).connect(muffle);
  effectsDry.connect(muffle);
  effectsWet.connect(hall);
  musicDry.connect(duck).connect(muffle);
  musicWet.connect(hall);

  /** Cents added to the pitch of everything. */
  const bend = new ConstantSourceNode(ctx, { offset: 0 });
  bend.start();
  return { ctx, effectsDry, effectsWet, musicDry, musicWet, duck, muffle, master, bend };
}

interface Rig extends ReturnType<typeof mixer> {
  /** Menu sounds have their own clock, so they still work while the game is paused. */
  menu: GainNode;
  effects: Record<Sfx, Sample>;
  loops: Record<Loop, { source: AudioBufferSourceNode; volume: GainNode; level: number }>;
  music: Music;
}

interface Voice {
  source: AudioBufferSourceNode;
  volume: GainNode;
  /** Peak loudness, which fades to nothing between `start` and `end`. */
  loud: number;
  start: number;
  end: number;
}

/** The last time an effect played. */
interface Recent {
  at: number;
  /** Grows with every quick repeat and cools down again. */
  heat: number;
  take: number;
  gain: number;
  volume: GainNode | null;
}

const mapped = async <K extends string, A, B>(table: Record<K, A>, make: (value: A) => Promise<B>): Promise<Record<K, B>> =>
  Object.fromEntries(await Promise.all(Object.entries<A>(table).map(async ([key, value]) => [key, await make(value)]))) as Record<K, B>;

async function render() {
  const bake = studio(RATE);
  const [effects, loops, instruments] = await Promise.all([
    mapped(EFFECTS, (effect) => bake(variations(effect), effect)),
    mapped(LOOPS, (steady) => bake([steady.layers], steady)),
    mapped(INSTRUMENTS, (voice) => bake(notesOf(voice), voice)),
  ]);
  return { effects, loops, instruments, room: chapel(RATE) };
}

/** All sound in the game. Everything is synthesised once, by `prepare`; after that it only plays samples. */
export class Sound {
  /** 0 exploring, 0.5 fighting, 1 boss or desperate. Layers of the score come and go on bar lines. */
  intensity = 0;

  private stock: ReturnType<typeof render> | null = null;
  private ready: Promise<void> | null = null;
  private world: AudioContext | null = null;
  private menu: AudioContext | null = null;
  private rig: Rig | null = null;
  private track: Track | null = null;
  private slow = 0;
  private paused = false;
  private halt: ReturnType<typeof setTimeout> | undefined;
  private voices: Voice[] = [];
  private readonly volume = { music: 1, effects: 1 };
  private readonly recent = new Map<Sfx, Recent>();

  /** Renders every sound. Makes no noise, so it needs no permission and can run while the page loads. */
  async prepare(): Promise<void> {
    await (this.stock ??= render()).catch(() => {});
  }

  /** Call inside a user gesture. Resolves when everything is playable. Safe to call again. */
  start(): Promise<void> {
    // Without a sound device the game simply plays on in silence.
    this.ready ??= this.build().catch(() => {});
    void this.menu?.resume();
    if (!this.paused) void this.world?.resume();
    return this.ready;
  }

  private async build(): Promise<void> {
    const ctx = (this.world = new AudioContext({ sampleRate: RATE }));
    const menu = (this.menu = new AudioContext({ sampleRate: RATE }));
    const menuBus = new GainNode(menu, STEREO);
    menuBus.connect(menu.destination);

    const { effects, loops: steady, instruments, room } = await (this.stock ??= render());
    const mix = mixer(ctx, room);
    const loops = await mapped(steady, async ({ buffer, gain: level }) => {
      const source = new AudioBufferSourceNode(ctx, { buffer, loop: true, loopStart: LOOP_FROM, loopEnd: LOOP_FROM + LOOP });
      const volume = new GainNode(ctx, { gain: 0 });
      source.connect(volume).connect(new StereoPannerNode(ctx)).connect(mix.effectsDry);
      if (source.detune) mix.bend.connect(source.detune);
      source.start(0, LOOP_FROM);
      return { source, volume, level };
    });
    const music = new Music(this, mix, instruments);
    this.rig = { ...mix, menu: menuBus, effects, loops, music };

    // Whatever was asked for while this was rendering.
    this.setVolume('music', this.volume.music);
    this.setVolume('effects', this.volume.effects);
    this.hush = this.slow;
    this.pause(this.paused);
    music.play(this.track);
    setInterval(() => music.book(), 100);
  }

  /** Fire and forget. rate multiplies pitch, pan is -1 to 1. */
  play(name: Sfx, { gain = 1, rate = 1, pan = 0 }: { gain?: number; rate?: number; pan?: number } = {}): void {
    const { rig } = this;
    if (!rig) return;
    const out = name.startsWith('ui') ? rig.menu : rig.effectsDry;
    // A stopped clock would save sounds up and play them all at once.
    if (out.context.state !== 'running') return;
    const now = out.context.currentTime;

    const recent = this.recent.get(name) ?? { at: -1, heat: 0, take: 0, gain: 0, volume: null };
    this.recent.set(name, recent);
    const { tuned, space, duck = 0, level } = EFFECTS[name];
    const { buffer, seconds, gain: trim } = rig.effects[name];
    // Each quick repeat is a little quieter, so thirty rocks at once are a roar and not a wall.
    const heat = recent.heat * Math.exp((recent.at - now) / 0.15);
    const force = gain / Math.sqrt(1 + heat);
    if (now - recent.at < APART) {
      if (gain > recent.gain) recent.volume?.gain.setTargetAtTime(force * trim, now, 0.003);
      recent.gain = Math.max(gain, recent.gain);
      return;
    }
    // Menu sounds are few and live on another clock, so they do not count as voices.
    const loud = force * 10 ** (level / 20);
    if (out !== rig.menu && !this.makeRoom(loud, now)) return;

    const speed = tuned ? rig.music.fit(rate) : rate * (0.98 + Math.random() * 0.04);
    const takes = Math.round(buffer.duration / seconds);
    const take = (recent.take + 1 + Math.floor(Math.random() * (takes - 1))) % takes;
    const ctx = out.context;
    const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: speed });
    const volume = new GainNode(ctx, { gain: force * trim });
    const panner = new StereoPannerNode(ctx, { pan });
    source.connect(volume).connect(panner).connect(out);
    source.start(now, take * seconds, seconds);
    Object.assign(recent, { at: now, heat: heat + 1, take, gain, volume });
    if (out === rig.menu) return;

    this.voices.push({ source, volume, loud, start: now, end: now + seconds / speed });
    if (space) panner.connect(new GainNode(ctx, { gain: space })).connect(rig.effectsWet);
    // Safari cannot detune samples. There, slow motion only muffles.
    if (source.detune) rig.bend.connect(source.detune);
    const dip = 1 - duck * Math.min(1, force * this.volume.effects);
    if (dip < rig.duck.gain.value) rig.duck.gain.cancelScheduledValues(now).setTargetAtTime(dip, now, 0.015).setTargetAtTime(1, now + 0.25, 0.4);
  }

  /** Frees a voice for a sound this loud. False when everything playing matters more. */
  private makeRoom(loud: number, now: number): boolean {
    this.voices = this.voices.filter((voice) => voice.end > now);
    if (this.voices.length < VOICES) return true;
    const presence = (voice: Voice): number => voice.loud * ((voice.end - now) / (voice.end - voice.start)) ** 2;
    const quietest = this.voices.reduce((a, b) => (presence(b) < presence(a) ? b : a));
    if (presence(quietest) > loud) return false;
    quietest.volume.gain.setTargetAtTime(0, now, 0.008);
    quietest.source.stop(now + 0.05);
    quietest.end = now;
    return true;
  }

  /** Continuous sounds. gain 0 silences; changes are smoothed. */
  loop(name: Loop, gain: number, rate = 1): void {
    if (!this.rig) return;
    const { source, volume, level } = this.rig.loops[name];
    const now = this.rig.ctx.currentTime;
    volume.gain.setTargetAtTime(gain * level, now, 0.05);
    source.playbackRate.setTargetAtTime(rate, now, 0.08);
  }

  /** Crossfades to a track. */
  music(track: Track | null): void {
    if (track === this.track) return;
    this.track = track;
    this.rig?.music.play(track);
  }

  /** 0 normal, 1 full slow motion: everything sinks and muffles. */
  get hush(): number {
    return this.slow;
  }
  set hush(amount: number) {
    this.slow = amount;
    if (!this.rig) return;
    const { ctx, bend, muffle } = this.rig;
    bend.offset.setTargetAtTime(-700 * amount, ctx.currentTime, 0.08);
    muffle.frequency.setTargetAtTime(20000 * 0.035 ** amount, ctx.currentTime, 0.08);
  }

  /** 0 to 1. */
  setVolume(kind: 'music' | 'effects', value: number): void {
    this.volume[kind] = value;
    if (!this.rig) return;
    const { musicDry, musicWet, effectsDry, effectsWet, menu } = this.rig;
    for (const { gain, context } of kind === 'music' ? [musicDry, musicWet] : [effectsDry, effectsWet, menu]) gain.setTargetAtTime(value, context.currentTime, 0.03);
  }

  /** Pause menu: everything stops, then carries on where it was. Menu sounds still play. */
  pause(paused: boolean): void {
    this.paused = paused;
    if (!this.rig) return;
    const { ctx, master } = this.rig;
    clearTimeout(this.halt);
    master.gain.setTargetAtTime(paused ? 0 : 1, ctx.currentTime, 0.015);
    // Stopping the clock at once would click, so it stops when the fade is over.
    if (paused) this.halt = setTimeout(() => void ctx.suspend(), 80);
    else void ctx.resume();
  }
}
