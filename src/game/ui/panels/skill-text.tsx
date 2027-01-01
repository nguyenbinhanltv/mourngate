import { Fragment, type ReactNode } from 'react';
import { DamageType, Slot } from '../../core/ids';
import { ANSWER, NAIL, RANK, SKILLS, type SkillDef } from '../../sim/tuning';
import type { HeroStats } from '../../systems/stats';
import { int, pct } from './ui';

export const SLOT_NAMES: Readonly<Record<number, string>> = {
  [Slot.Basic]: 'Basic', [Slot.Core]: 'Core', [Slot.Tactical]: 'Tactical', [Slot.Guard]: 'Defensive', [Slot.Ultimate]: 'Ultimate', [Slot.Swap]: 'Stance', [Slot.Evade]: 'Mobility', [Slot.Potion]: 'Potion',
};
const TYPE_NAMES: Readonly<Record<number, string>> = {
  [DamageType.Physical]: 'Physical', [DamageType.Holy]: 'Holy', [DamageType.Fire]: 'Fire', [DamageType.Frost]: 'Frost', [DamageType.Shadow]: 'Shadow', [DamageType.Bleed]: 'Bleed', [DamageType.Poison]: 'Poison',
};
export const typeName = (dtype: number): string => TYPE_NAMES[dtype] ?? '';
export const skillOf = (classId: number, slot: number): SkillDef | undefined => SKILLS[classId]?.find((s) => s.slot === slot);

const one = (v: number): string => String(Math.round(v * 10) / 10);

/** Numbers in the text stand between asterisks and are set in the pale yellow of the reference. */
export const Marked = ({ text }: { text: string }): ReactNode => text.split('*').map((part, i) => (i % 2 ? <b key={i}>{part}</b> : <Fragment key={i}>{part}</Fragment>));

type Dmg = (coef: number) => string;
/** Both classes end an elite the same way. */
const LAST_NAIL = `The Last Nail: one blow ends an elite below *${pct(NAIL.below)}* life, or below *${pct(NAIL.belowOpen)}* while staggered. You cannot be hit meanwhile and regain *${pct(NAIL.heal)}* life.`;
/** What each skill does, from the numbers in sim/tuning.ts. */
const TEXT: Readonly<Record<string, (k: SkillDef, dmg: Dmg, barrier: (v: number) => string) => string>> = {
  penance: (k, d) => `Two cuts for ${d(k.steps[0]!.coef)} and ${d(k.steps[1]!.coef)} damage, then a wide third for ${d(k.steps[2]!.coef)} that throws enemies back. ${LAST_NAIL}`,
  cindercleave: (k, d) => `A burning cut sends a wave of fire *${one(k.range)} m* forward for ${d(k.steps[0]!.coef)} damage. Struck enemies burn for ${d(k.p.burnCoef! * k.p.burnSeconds! * 2)} more over *${k.p.burnSeconds}* seconds.`,
  gallowschains: (k, d) => `Chains fall at the cursor for ${d(k.steps[0]!.coef)} damage, drag everything within *${one(k.radius)} m* together, stun for *${k.p.stun}* seconds and leave enemies Exposed for *${k.p.vulnerable}*.`,
  reliquaryward: (k, d, b) => `Raise a ward for *${k.p.duration}* seconds: a barrier of ${b(k.p.barrier!)} maximum life and *${pct(k.p.reduction!)}* less damage taken. The burst deals ${d(k.steps[0]!.coef)} and pushes enemies away.`,
  requiem: (k, d) => `Leap to where you aim, up to *${one(k.range)} m* away, and drive the blade into the ground. *${k.p.pulses}* rings of light grow to *${one(k.radius)} m* and deal ${d(k.steps[0]!.coef)} damage in all, then empower you for *${k.p.empower}* seconds.`,
  changeofvow: (k, d) => `Trade one vow for the other: ${d(k.steps[0]!.coef)} frost damage around you that chills for *${k.p.chill}* seconds, and *${k.p.empower}* seconds of empowered blows.`,
  rimeshards: (k, d) => `Throw a shard for ${d(k.steps[0]!.coef)} damage that chills. Every third cast throws *${k.p.lastShots}*, each for ${d(k.steps[2]!.coef)}. ${LAST_NAIL}`,
  hollowstar: (k, d) => `A slow star passes through everything, dealing ${d(k.steps[0]!.coef)} every *${k.p.tick}* seconds. It ends in a burst for ${d(k.p.burstCoef!)} within *${one(k.p.burstRadius!)} m*.`,
  wintersgrasp: (k, d) => `Ice closes at the cursor for ${d(k.steps[0]!.coef)} damage and freezes everything within *${one(k.radius)} m* for *${k.p.freeze}* seconds. The ground stays cold for *${k.p.field}*.`,
  shroudoffrost: (k, d, b) => `Wrap yourself in rime for *${k.p.duration}* seconds: a barrier of ${b(k.p.barrier!)} maximum life and *${pct(k.p.reduction!)}* less damage taken. The burst deals ${d(k.steps[0]!.coef)} and chills.`,
  starlesswinter: (k, d) => `Call a storm *${one(k.radius)} m* wide that follows the cursor for *${k.p.duration}* seconds and deals ${d(k.steps[0]!.coef)} every *${k.p.tick}* seconds.`,
  umbralveil: (k, d) => `Step through the veil: ${d(k.steps[0]!.coef)} fire damage around you, which bursts on chilled enemies, and *${k.p.empower}* seconds of empowered spells.`,
};
const EVADE_TEXT = `Dash through danger. You cannot be hit for most of the movement. The Answer: when a blow goes through you, your next basic attack or core skill within *${ANSWER.seconds}* seconds lands with full force and staggers *${ANSWER.stagger}* times as much.`;

const damageRank = (rank: number): number => 1 + RANK.damage * (rank - 1);

/** Description of the skill in a slot at a rank, with the hero's own numbers. */
export function skillBody(classId: number, slot: number, rank: number, s: HeroStats): string {
  const k = skillOf(classId, slot);
  if (!k) return EVADE_TEXT;
  const average = ((s.damageMin + s.damageMax) / 2) * (1 + s.typeDamage[k.dtype]!);
  const dmg: Dmg = (coef) => `*${int(average * coef * damageRank(rank))}* [${pct(coef * damageRank(rank), 0)}]`;
  return TEXT[k.id]?.(k, dmg, (v) => `*${pct(v * (1 + RANK.barrier * (rank - 1)))}*`) ?? '';
}

/** Cooldown, cost and charge lines. */
export function skillLines(classId: number, slot: number, s: HeroStats, resource: string): string[] {
  const k = skillOf(classId, slot);
  if (!k) return [`Charges: *${s.evadeCharges}*`, `Recharge: *${one(s.evadeCooldown)}* seconds`];
  const out: string[] = [];
  if (k.cost > 0) out.push(`${resource} cost: *${k.cost}*`);
  if (k.gain > 0) out.push(`Generates *${int(k.gain * s.resourceGain)}* ${resource}`);
  if (k.cooldown > 0) out.push(`Cooldown: *${one(k.cooldown * (1 - s.cooldownReduction))}* seconds`);
  return out;
}
