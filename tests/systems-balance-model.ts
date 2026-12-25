import type { LevelDef } from '@/contracts/level';
import { CELL } from '@/game/core/constants';
import { ClassId, DamageType, EnemyType, Rarity, Slot, Tier, type RarityT } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { createWorld } from '@/game/sim/create';
import { spawnEnemy } from '@/game/sim/enemies';
import { resetHero } from '@/game/sim/hero';
import { stepWorld } from '@/game/sim/step';
import { BOSS, BUFF, ENEMIES, MODS, RANK, REACTION, SKILLS } from '@/game/sim/tuning';
import { createInput } from '@/game/sim/world';
import { generateItem } from '@/game/systems/item-gen';
import { EQUIP_SLOT_COUNT, EquipSlot, type EquipSlotT, type Profile } from '@/game/systems/items';
import { PARAGON_BOARDS, PARAGON_LEVEL, PARAGON_SIZE, PARAGON_SOCKET, PARAGON_START, ParagonKind, allocateParagon, freeParagonPoints } from '@/game/systems/paragon';
import { createProfile } from '@/game/systems/profile';
import { SKILL_TREES, SkillMod, allocateSkill, freeSkillPoints } from '@/game/systems/skill-tree';
import { compareItem, computeStats, xpForLevel } from '@/game/systems/stats-compute';
import { createStats, type HeroStats } from '@/game/systems/stats';
import { monsterLevel } from '@/game/systems/tiers';

/** Expected-value model of a competent player with typical gear. No randomness beyond the gear rolls. */

/** What a slot typically wears: rarity follows level, gear lags a little behind. */
function typicalRarity(level: number, slot: number): RarityT {
  if (level < 4) return Rarity.Common;
  if (level < 10) return Rarity.Magic;
  if (level >= 45 || (level >= 28 && slot % 2 === 0)) return Rarity.Legendary;
  return Rarity.Rare;
}

const CANDIDATES = 3;
/** Paragon points a hero at the level cap has earned on the way up, per difficulty tier. */
export const CLIMB_PARAGON = 14;

export function typicalHero(level: number, classId: number, tier: number, seed: number, extraParagon = 0): { profile: Profile; stats: HeroStats } {
  const rng = new Rng(seed * 7919 + level * 31 + classId);
  const p = createProfile();
  p.classId = classId;
  p.level = level;
  p.tier = tier;
  p.tierUnlocked = tier;
  p.paragonPoints = Math.max(0, level - PARAGON_LEVEL + 1) + extraParagon;
  spendSkills(p);
  spendParagon(p);
  if (level > 1) {
    const ilvl = Math.max(1, monsterLevel(level, tier) - Math.min(3, Math.floor(level / 5)));
    for (let s = 0; s < EQUIP_SLOT_COUNT; s++) {
      const slot = s as EquipSlotT;
      const defensive = slot === EquipSlot.Helm || slot === EquipSlot.Armor;
      let bestScore = -Infinity;
      let best = p.equipped[classId]![slot]!;
      for (let i = 0; i < CANDIDATES; i++) {
        const it = generateItem(rng, ilvl, typicalRarity(level, s), slot, 1000 + s * 10 + i, classId);
        const d = compareItem(p, it);
        const score = defensive ? d.toughness : d.attack;
        if (score > bestScore) {
          bestScore = score;
          best = it;
        }
      }
      best.upgraded = Math.min(5, Math.floor(level / 12));
      p.equipped[classId]![slot] = best;
    }
  }
  const stats = createStats();
  computeStats(p, stats);
  return { profile: p, stats };
}

/** Core and ultimate first, then whatever is open from the top of the tree. */
function spendSkills(p: Profile): void {
  const wanted = ['core', 'ultimate', 'basic', 'hymnOfRuin', 'polarNight', ...SKILL_TREES[p.classId]!.map((n) => n.id)];
  while (freeSkillPoints(p) > 0 && wanted.some((id) => allocateSkill(p, id)));
}

/** Straight to the glyph socket, then to the nearest rare cells. */
function spendParagon(p: Profile): void {
  const board = PARAGON_BOARDS[p.classId]!;
  const targets = [PARAGON_SOCKET, ...board.filter((c) => c.kind === ParagonKind.Rare).map((c) => c.id), ...board.map((c) => c.id)];
  for (const target of targets) {
    if (board[target]!.kind === ParagonKind.Empty) continue;
    for (const id of pathTo(p, target)) if (freeParagonPoints(p) <= 0 || !allocateParagon(p, id)) break;
    if (freeParagonPoints(p) <= 0) return;
  }
}

function pathTo(p: Profile, target: number): number[] {
  const board = PARAGON_BOARDS[p.classId]!;
  const from = new Map<number, number>();
  const queue = [PARAGON_START, ...p.paragon[p.classId]!];
  for (const id of queue) from.set(id, -1);
  while (queue.length > 0 && !from.has(target)) {
    const id = queue.shift()!;
    const col = id % PARAGON_SIZE;
    for (const next of [id - PARAGON_SIZE, id + PARAGON_SIZE, col > 0 ? id - 1 : -1, col < PARAGON_SIZE - 1 ? id + 1 : -1]) {
      if (from.has(next) || (board[next]?.kind ?? ParagonKind.Empty) === ParagonKind.Empty) continue;
      from.set(next, id);
      queue.push(next);
    }
  }
  const path: number[] = [];
  for (let id = target; from.get(id) !== undefined && from.get(id) !== -1; id = from.get(id)!) path.unshift(id);
  return path;
}

/** Average damage of one hit, critical strikes and overpower averaged in. */
export function averageHit(s: HeroStats, slot: number, coef: number, dtype: number): number {
  const rank = 1 + RANK.damage * (s.skillRank[slot]! - 1);
  return averageWeapon(s) * coef * rank * (1 + s.typeDamage[dtype]!) * (1 + s.critChance * s.critDamage) * (1 + s.overpowerChance * s.overpowerDamage);
}
const averageWeapon = (s: HeroStats): number => (s.damageMin + s.damageMax) / 2;
const typed = (s: HeroStats, dtype: number): number => 1 + s.typeDamage[dtype]!;
const has = (s: HeroStats, slot: number, bit: number): boolean => (s.skillMods[slot]! & bit) !== 0;

/** What one cast does to a single target that stands still: coefficient of all blows, how many there are, and wounds (damage over time in weapon damage, the bonus of its type included). */
interface CastValue { coef: number; blows: number; wound: number; gain: number }

/**
 * One enemy standing still: how wide it is and from how far the hero fights it. Decides which shards and stars connect.
 * `open` is the share of the fight in which it lies staggered.
 */
export interface Target { radius: number; distance: number; open: number }

/** How many of `count` missiles, `spreadDeg` apart and centred on the target, touch it. */
function connecting(target: Target, count: number, spreadDeg: number, missileRadius: number): number {
  let hits = 0;
  for (let k = 0; k < count; k++) if (misses(target, (k - (count - 1) / 2) * spreadDeg) <= target.radius + missileRadius) hits++;
  return hits;
}
const misses = (target: Target, deg: number): number => target.distance * Math.abs(Math.sin((deg * Math.PI) / 180));

/** Share of a wound that has not run out yet when the combo comes to its third blow. */
const STILL_OWED = 0.8;

function castValue(s: HeroStats, classId: number, slot: number, combo: number, target: Target): CastValue {
  const skill = SKILLS[classId]![slot]!;
  const coef = skill.steps[combo]!.coef;
  const last = combo === skill.steps.length - 1;
  if (classId === ClassId.Penitent) {
    if (slot === Slot.Basic) {
      const wave = last && has(s, slot, SkillMod.thirdHitWave) ? MODS.thirdHitWave.coef : 0;
      const bleeds = has(s, slot, SkillMod.bleedEdge);
      // The third blow always overpowers, and Hemorrhage collects what the first two wounds still owe.
      const torn = last && bleeds ? { blow: (1 + s.overpowerDamage) / (1 + s.overpowerChance * s.overpowerDamage), owed: 2 * STILL_OWED * (REACTION.hemorrhage.rest - 1) } : { blow: 1, owed: 0 };
      return { coef: coef * torn.blow + wave, blows: wave > 0 ? 2 : 1, wound: bleeds ? MODS.bleedEdge.coef * (1 + torn.owed) * typed(s, DamageType.Bleed) : 0, gain: last ? skill.p.lastGain! : skill.gain };
    }
    if (slot === Slot.Core) {
      const wave = has(s, slot, SkillMod.twinWave) ? MODS.twinWave.coef * coef : 0;
      const ticks = has(s, slot, SkillMod.emberground) ? Math.floor(MODS.emberground.seconds / MODS.emberground.tick) : 0;
      const blows = 1 + (wave > 0 ? 1 : 0) + ticks;
      const detonations = has(s, slot, SkillMod.critDetonate) ? blows * s.critChance * MODS.critDetonate.coef : 0;
      return { coef: coef + wave + ticks * MODS.emberground.coef, blows, wound: (skill.p.burnCoef! * skill.p.burnSeconds! + detonations) * typed(s, DamageType.Fire), gain: skill.gain };
    }
    if (slot === Slot.Tactical && has(s, slot, SkillMod.echo)) return { coef: coef * (1 + MODS.echo.coef), blows: 2, wound: 0, gain: skill.gain };
    if (slot === Slot.Ultimate) {
      const fourth = has(s, slot, SkillMod.fourthPulse) ? MODS.fourthPulse.coef : 0;
      return { coef: coef * skill.p.pulses! + fourth, blows: skill.p.pulses! + (fourth > 0 ? 1 : 0), wound: 0, gain: skill.gain };
    }
    return { coef, blows: 1, wound: 0, gain: skill.gain };
  }
  if (slot === Slot.Basic) {
    const split = has(s, slot, SkillMod.splitShards);
    const shots = (last ? skill.p.lastShots! : skill.p.shots!) + (split ? MODS.splitShards.shots : 0);
    const hits = connecting(target, shots, split ? MODS.splitShards.spreadDeg : skill.arcDeg, skill.radius);
    // Every shard brings its share of the resource.
    return { coef: coef * hits * (split ? MODS.splitShards.share : 1), blows: hits, wound: 0, gain: (skill.gain * hits) / shots };
  }
  if (slot === Slot.Core) {
    // The star ticks on its way through the target and bursts just behind it. Its twin does the same at an angle.
    const reach = skill.radius * s.areaSize + target.radius;
    const end = Math.max(skill.p.nearest!, target.distance + skill.p.past!);
    const burst = skill.p.burstCoef! * (has(s, slot, SkillMod.shatterBurst) ? 1 + MODS.shatterBurst.bonus : 1);
    const star = (deg: number): number => {
      const aside = misses(target, deg);
      if (aside >= reach) return 0;
      const half = Math.sqrt(reach * reach - aside * aside);
      const along = target.distance * Math.cos((deg * Math.PI) / 180);
      const under = Math.min(end, along + half) - Math.max(0, along - half);
      const hits = Math.hypot(aside, end - along) < skill.p.burstRadius! * s.areaSize + target.radius;
      return (coef * under) / skill.p.speed! / skill.p.tick! + (hits ? burst : 0);
    };
    const twin = has(s, slot, SkillMod.twinStar) ? MODS.twinStar.coef * star(MODS.twinStar.spreadDeg) : 0;
    return { coef: star(0) + twin, blows: Math.round(reach / skill.p.speed! / skill.p.tick!) + (twin > 0 ? 3 : 1), wound: 0, gain: 0 };
  }
  if (slot === Slot.Tactical && has(s, slot, SkillMod.secondFrost)) return { coef: coef * (1 + MODS.secondFrost.coef), blows: 2, wound: 0, gain: skill.gain };
  if (slot === Slot.Ultimate) {
    const seconds = skill.p.duration! + (has(s, slot, SkillMod.longWinter) ? MODS.longWinter.seconds : 0);
    const blows = Math.floor(seconds / skill.p.tick!);
    return { coef: coef * blows, blows, wound: 0, gain: skill.gain };
  }
  return { coef, blows: 1, wound: 0, gain: skill.gain };
}

/** Damage per second of a hero who never stops attacking one target: the real cooldowns, costs, cast times and cancels. */
export function fullDps(s: HeroStats, classId: number, target: Target, seconds = 120): number {
  const skills = SKILLS[classId]!;
  const ready = new Float64Array(skills.length);
  const next = (t: number, resource: number): number => {
    for (const slot of [Slot.Ultimate, Slot.Tactical, Slot.Guard]) if (t >= ready[slot]!) return slot;
    return resource >= skills[Slot.Core]!.cost ? Slot.Core : Slot.Basic;
  };
  let t = 0;
  let resource = s.maxResource;
  let combo = 0;
  let empowered = 0;
  let vulnerable = 0;
  let burning = 0;
  let detonated = -1;
  let damage = 0;
  let slot = next(0, resource);
  while (t < seconds) {
    const skill = skills[slot]!;
    const at = slot === Slot.Basic ? combo : 0;
    const step = skill.steps[at]!;
    const boost = t < empowered ? 1 + BUFF.requiemDamage : 1;
    const exposed = t < vulnerable ? 1 + s.vulnerableDamage : 1;
    const value = castValue(s, classId, slot, at, target);
    damage += (averageHit(s, slot, value.coef, skill.dtype) + value.wound * averageWeapon(s)) * boost * exposed;
    // Reaction: a critical strike on something burning and vulnerable explodes for the damage of that blow.
    if (t < burning && t < vulnerable && t >= detonated + REACTION.cooldown) {
      const lead = Math.min(step.coef, value.coef);
      const rest = (value.coef - lead) / Math.max(1, value.blows - 1);
      const later = 1 - (1 - s.critChance) ** (value.blows - 1);
      const blow = s.critChance * lead + (1 - s.critChance) * later * rest;
      const crit = (averageHit(s, slot, blow, skill.dtype) * (1 + s.critDamage)) / (1 + s.critChance * s.critDamage);
      damage += crit * REACTION.detonate.share * boost * exposed;
      if (s.critChance + (1 - s.critChance) * later > 0.5) detonated = t;
    }
    if (skill.id === 'cindercleave') burning = t + skill.p.burnSeconds!;
    if (slot === Slot.Ultimate) empowered = t + skill.p.empower!;
    if (skill.p.vulnerable) vulnerable = Math.max(vulnerable, t + skill.p.vulnerable + (slot === Slot.Tactical && has(s, slot, SkillMod.drag) && classId === ClassId.Penitent ? MODS.drag.vulnerable : 0));
    if (skill.cooldown > 0) ready[slot] = t + skill.cooldown * (1 - s.cooldownReduction);
    resource = Math.min(s.maxResource, resource - skill.cost + value.gain * s.resourceGain);
    combo = slot === Slot.Basic ? (combo + 1) % skill.steps.length : combo;
    // Another skill cuts the recovery short, the same one waits for the whole swing.
    const lead = (step.windup + step.active) / s.attackSpeed;
    const cut = lead + (step.recover * skill.cancelAt) / s.attackSpeed;
    const full = lead + step.recover / s.attackSpeed;
    let following = next(t + cut, resource + s.resourceRegen * cut);
    const cast = following === slot ? full : cut;
    resource = Math.min(s.maxResource, resource + s.resourceRegen * cast);
    if (following === slot) following = next(t + cast, resource);
    slot = following;
    t += cast;
  }
  return damage / t;
}

/**
 * Share of a fight against one dangerous enemy that is left for hitting it: the rest goes to dodging, walking and adds.
 * The bot of sim/bot.ts reaches 0.8 with the Penitent and 0.6 with the Rimebinder; a good player has slower hands.
 */
const UPTIME = 0.55;
/** Two stagger windows in a boss fight of two minutes: nothing to dodge, and every blow hurts more. */
const BOSS_OPEN = (2 * BOSS.staggerSeconds) / 120;
export const expectedDps = (s: HeroStats, classId: number, target: Target): number =>
  fullDps(s, classId, target) * (UPTIME * (1 - target.open) + BOSS.staggerVulnerable * target.open);

/** Hits needed to kill a pack enemy with the opening basic combo, or with the core skill. */
export function hitsToKill(s: HeroStats, classId: number, hp: number, slot: number, target: Target): number {
  const skill = SKILLS[classId]![slot]!;
  let left = hp;
  for (let hits = 1; hits < 100; hits++) {
    const value = castValue(s, classId, slot, (hits - 1) % skill.steps.length, target);
    left -= averageHit(s, slot, value.coef, skill.dtype) + value.wound * averageWeapon(s);
    if (left <= 0) return hits;
  }
  return 100;
}

export const CLASSES = [ClassId.Penitent, ClassId.Rimebinder] as const;
export const mean = (list: readonly number[]): number => list.reduce((a, b) => a + b, 0) / list.length;
export const totalXpTo = (level: number): number => {
  let sum = 0;
  for (let l = 1; l < level; l++) sum += xpForLevel(l);
  return sum;
};

/** Pack soldiers and elites are narrow, the great enemies are wide. The Rimebinder keeps his distance. */
export const targetOf = (type: number, classId: number): Target => {
  const great = type === EnemyType.Boss || type === EnemyType.Wright;
  return {
    radius: ENEMIES[type]!.radius,
    distance: classId === ClassId.Penitent ? (great ? 2.5 : 2) : great ? 6 : type === EnemyType.Husk ? 3 : 4,
    open: great ? BOSS_OPEN : 0,
  };
};

/** Cells per side. */
const ARENA = 60;
const arena = (): LevelDef => ({
  id: 'range', name: 'Range', seed: 1, w: ARENA, h: ARENA, originX: (-ARENA * CELL) / 2, originZ: (-ARENA * CELL) / 2,
  cells: new Uint8Array(ARENA * ARENA).fill(1), zone: new Uint8Array(ARENA * ARENA), zones: [{ id: 'range', name: 'Range', mood: 'crypt' }],
  props: [], lights: [], breakables: [], spawns: [], gates: [], stations: [], heroSpawn: { x: 0, z: 0, yaw: 0 }, boss: null,
});

/** The same as fullDps, measured in the real simulation: the hero presses whatever is ready against a dummy that cannot die. */
export function measuredDps(stats: HeroStats, classId: number, target: Target, seed: number, seconds = 60): number {
  const w = createWorld(arena(), stats, seed);
  w.hero.classId = classId;
  resetHero(w);
  w.debug.god = w.debug.freezeAi = true;
  const i = spawnEnemy(w, EnemyType.Oathbound, 0, target.distance, Tier.Elite, 0, -1, false);
  const e = w.enemies;
  e.maxHp[i] = e.hp[i] = 1e12;
  e.radius[i] = target.radius;
  const input = createInput();
  input.stand = true;
  input.aimZ = target.distance;
  const core = SKILLS[classId]![Slot.Core]!.cost;
  for (let step = 0; step < seconds * 60; step++) {
    const h = w.hero;
    const ready = [Slot.Ultimate, Slot.Tactical, Slot.Guard].find((slot) => h.cooldown[slot]! <= 0);
    input.held = input.pressed = 1 << (ready ?? (h.resource >= core ? Slot.Core : Slot.Basic));
    // Neither knockback nor lunges may change the distance, and the model knows no stagger: a boss fills his bar far slower than this dummy.
    e.stagger[i] = 0;
    e.x[i] = h.x = h.z = 0;
    e.z[i] = target.distance;
    stepWorld(w, input, 1 / 60);
    w.events.clear();
  }
  return w.run.damage / seconds;
}
