import { CANDLES } from '../sim/tuning';

/** Everything the interface says about the candles of a vigil (docs/vigil-candles.md). */
export interface CandleWords {
  /** Whose candle it is: one of the town's dead, by what they did. */
  name: string;
  /** What it gives him and what it asks for, each short enough for one line of a card. */
  gives: string;
  asks: string;
}

const pct = (share: number): string => `${Math.round(Math.abs(share) * 100)}%`;
const c = CANDLES;

/** By Light. */
export const CANDLE_WORDS: readonly CandleWords[] = [
  { name: 'The Ferrywoman', gives: `You walk ${pct(c.ferrywoman.pace - 1)} faster`, asks: `The dead walk ${pct(c.ferrywoman.theirs - 1)} faster` },
  { name: 'The Smith', gives: `Your blows deal ${pct(c.smith.strike - 1)} more`, asks: `Theirs deal ${pct(c.smith.theirs - 1)} more` },
  { name: 'The Midwife', gives: `A globe for every ${c.midwife.every} slain`, asks: 'No vials between the waves' },
  { name: 'The Hangman', gives: `The Last Nail falls at ${c.hangman.below}× the life`, asks: 'One more elite in every wave' },
  { name: 'The Gravedigger', gives: 'The slain burst among their own', asks: `${pct(c.gravedigger.more - 1)} more of them come` },
  { name: 'The Glassblower', gives: `${pct(c.glassblower.crit)} more critical strikes`, asks: `Barriers hold ${pct(1 - c.glassblower.barrier)} less` },
  { name: 'The Sexton', gives: `Skills return ${pct(1 - c.sexton.cooldown)} sooner`, asks: `Healing gives ${pct(1 - c.sexton.healing)} less` },
  { name: 'The Lamplighter', gives: `Evade returns ${pct(1 - c.lamplighter.evade)} sooner`, asks: `${c.lamplighter.champions}× as many champions` },
  { name: 'The Almoner', gives: `${c.almoner.gold}× the gold, and rarer finds`, asks: `The dead have ${pct(c.almoner.theirs - 1)} more life` },
];
/** When they rise. */
export const CANDLES_LIT = { kicker: 'Three candles rise', title: 'Stand by one to keep it.' } as const;
export const CANDLE_KEPT = 'Burns until you fall';
/** Over the names in the tracker. */
export const CANDLES_HELD = 'Candles kept';
