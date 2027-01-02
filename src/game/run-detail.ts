import type { RunDetail } from './api';
import { ContractState, Reaction, SLOT_COUNT, Slot, Tier } from './core/ids';
import { Cause, culpritOf, Source, SOURCE_COUNT } from './sim/ledger';
import { ENEMIES, SKILLS } from './sim/tuning';
import { ATTACK_SLOTS, type World } from './sim/world';
import { POWERS } from './systems/items-powers';
import { DUNGEON_AFFIXES } from './systems/tiers';
import { BELL_WORDS } from './ui/bell-words';
import { CONTRACT_WORDS } from './ui/contract-words';
import { eliteName } from './ui/nameplates';

/** Turns the numbers a run collected (sim/ledger.ts) into names for the summary. */

const MOST_SOURCES = 8;

interface Named {
  source: string;
  name: string;
}
const REACTIONS: Readonly<Record<number, Named>> = {
  [Reaction.Shatter]: { source: 'shatter', name: 'Shatter' },
  [Reaction.Thermal]: { source: 'thermal', name: 'Thermal Shock' },
  [Reaction.Hemorrhage]: { source: 'hemorrhage', name: 'Hemorrhage' },
  [Reaction.Detonate]: { source: 'detonate', name: 'Detonation' },
};
/** By Source. */
const NAMES: readonly (Named | undefined)[] = Array.from({ length: SOURCE_COUNT }, (_, by) => {
  if (by < Source.Burn) {
    const slot = by % SLOT_COUNT;
    if (slot === Slot.Evade) return { source: 'evade', name: 'Evade' };
    const skill = SKILLS[Math.floor(by / SLOT_COUNT)]?.[slot];
    return skill && { source: skill.id, name: skill.name };
  }
  if (by === Source.Burn) return { source: 'burn', name: 'Burning' };
  if (by === Source.Bleed) return { source: 'bleed', name: 'Bleeding' };
  if (by === Source.Thorns) return { source: 'thorns', name: 'Thorns' };
  if (by < Source.Thorns) return REACTIONS[by - Source.Reaction];
  if (by === Source.Candle) return { source: 'candle', name: 'The Gravedigger\'s candle' };
  const bell = BELL_WORDS[by - Source.Bell];
  if (bell) return { source: bell.icon, name: bell.name };
  const power = POWERS[by - Source.Power];
  return power && { source: power.id, name: power.name };
});
/** What the affixes of elites strike with, by affix bit index. */
const AFFIX_BLOWS: Readonly<Record<number, string>> = { 0: 'Frostbound Burst', 1: 'Volatile Burst', 6: 'Blighted Ground', 7: 'Called Lightning' };

export function runDetail(w: World): RunDetail {
  const { run } = w;
  const { contract } = w.level;
  const damage: RunDetail['damage'] = [];
  run.bySource.forEach((amount, by) => {
    const named = NAMES[by];
    if (named && amount > 0) damage.push({ ...named, amount });
  });
  damage.sort((a, b) => b.amount - a.amount);
  damage.length = Math.min(damage.length, MOST_SOURCES);
  return {
    damage, dealt: run.damage, bestHit: { ...(NAMES[run.maxHitBy] ?? { source: '', name: '' }), amount: run.maxHit },
    taken: run.taken, eliteKills: run.eliteKills, potions: run.potions, deaths: run.deaths, killer: killerOf(run.killer),
    contract: contract ? { name: CONTRACT_WORDS[contract.kind]!.title, kept: w.contract.state === ContractState.Kept } : null,
    candles: w.candles.taken,
    lights: w.wisps.home + w.wisps.set > 0 ? { home: w.wisps.home, set: w.wisps.set } : null,
  };
}

export function killerOf(code: number): RunDetail['killer'] {
  const by = culpritOf(code);
  if (!by) return null;
  const { cause, type, tier, seed } = by;
  const affliction = cause >= Cause.Dungeon && cause < Cause.Crack ? DUNGEON_AFFIXES[cause - Cause.Dungeon]!.name : '';
  const attack = cause === Cause.Crack ? 'Burning Ground' : affliction || (cause >= Cause.Affix ? AFFIX_BLOWS[cause - Cause.Affix]! : ENEMIES[Math.floor(cause / ATTACK_SLOTS)]!.attacks[cause % ATTACK_SLOTS]!.name);
  return { name: type < 0 ? 'The descent itself' : tier === Tier.Elite ? eliteName(seed) : ENEMIES[type]!.name, attack };
}
