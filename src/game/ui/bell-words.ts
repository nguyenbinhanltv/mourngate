import { BellEnd, Slot } from '../core/ids';
import { BELL_LIGHT } from '../render/bell-look';
import { SKILLS } from '../sim/tuning';
import type { Rgb } from './icons';

/** Everything the interface says about a standing bell (docs/standing-bells.md). */
export interface BellWords {
  name: string;
  /** The whole rule in one line: the banner when he rings it. {swap} is the skill that changes the weapon, see `bellLine`. */
  rule: string;
  /** Glyph of the tile, the banner and the end screen. */
  icon: string;
}

/** By BellRule. */
export const BELL_WORDS: readonly BellWords[] = [
  { name: 'Bell of the Dead', rule: 'Each kill tolls and strikes all beside it.', icon: 'belldead' },
  { name: 'Bell of Vows', rule: 'Each {swap} tolls. Your next core skill is free.', icon: 'bellvow' },
  { name: 'Wayfarer\'s Bell', rule: 'Evade freely. Each landing tolls.', icon: 'bellstep' },
  { name: 'Bell Across the Water', rule: 'Each blow tolls on the farthest foe.', icon: 'bellfar' },
];
/** The rule in the words of a class: each has its own name for the skill it asks for, and that name is what he looks for in the bar. */
export const bellLine = (rule: number, classId: number): string => BELL_WORDS[rule]!.rule.replace('{swap}', SKILLS[classId]![Slot.Swap]!.name);
/** What a toll strikes when it falls on somebody whom a toll has killed. */
export const BELL_ECHO = 'Echo of the Dead';
/** On the ground before anybody knows which one it is, and in the legend of the map. */
export const STANDING_BELL = 'Standing Bell';
/** The whole pack fell while the rule held. */
export const BELL_PAID = { kicker: 'The bell is answered', title: 'They lie still again' } as const;
/** Why the rule went before its time, by BellEnd. */
export const BELL_CUT: Readonly<Record<number, string>> = { [BellEnd.Silenced]: 'The bell will not ring for him.' };

const rgbOf = (hex: number): Rgb => [hex >> 16, (hex >> 8) & 255, hex & 255];
/** Light of each rule for the canvases, by BellRule. */
export const BELL_RGB: readonly Rgb[] = BELL_LIGHT.map(rgbOf);
