import type { Boon } from './types.ts';

/** Powerups that run out. */
export const TIMED = {
  overdrive: { id: 'overdrive', name: 'Overdrive', text: 'Guns fire twice as fast for free', seconds: 10, apply: (s) => { s.haste *= 2; s.cost = 0; } },
  mirror: { id: 'mirror', name: 'Mirror', text: 'Enemy shots bounce back', seconds: 9, apply: (s) => { s.mirror = true; } },
} satisfies Record<string, Boon>;

const upgrade = (sort: Boon['sort'], id: string, name: string, text: string, apply: Boon['apply']): Boon => ({ sort, id, name, text, seconds: Infinity, apply });

/** One is stolen at every gate. All of them stack. */
export const UPGRADES: Boon[] = [
  upgrade('gun', 'barrel', 'Extra barrels', 'Pulse fires two more bolts', (s) => { s.barrels += 2; }),
  upgrade('gun', 'pellets', 'Wide mouth', 'Scatter fires half again as much', (s) => { s.pellets += 6; }),
  upgrade('gun', 'chains', 'Forked arc', 'Arc jumps to three more foes', (s) => { s.chains += 3; }),
  upgrade('gun', 'rail', 'Quick rail', 'Rail recharges twice as fast', (s) => { s.railCharge /= 2; }),
  upgrade('gun', 'locks', 'Full clutch', 'Four more missile locks', (s) => { s.locks += 4; }),
  upgrade('gadget', 'toss', 'Heavy throw', 'Thrown things hit twice as hard', (s) => { s.toss *= 2; }),
  upgrade('gadget', 'ram', 'Iron beak', 'Boost into foes to break them', (s) => { s.ram += 150; }),
  upgrade('gadget', 'shriek', 'Loud shriek', 'Shriek returns twice as fast', (s) => { s.shriekEvery /= 2; s.shriekRadius += 50; }),
  upgrade('gadget', 'hole', 'Hungry star', 'Singularity charges twice as fast', (s) => { s.holeKills /= 2; }),
  upgrade('ship', 'feather', 'Another feather', 'One more feather of hull', (s) => { s.feathers += 1; }),
  upgrade('ship', 'regen', 'Warm down', 'The shield refills twice as fast', (s) => { s.regen *= 2; }),
  upgrade('ship', 'wing', 'Long wings', 'Boost refills twice as fast', (s) => { s.wing *= 2; }),
  upgrade('gadget', 'reach', 'Long talon', 'The Talon reaches half again as far', (s) => { s.reach *= 1.5; }),
  upgrade('ship', 'cost', 'Thrift', 'Guns and missiles cost a third less', (s) => { s.cost *= 0.67; }),
];
