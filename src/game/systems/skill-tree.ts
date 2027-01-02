import { ClassId, Slot, SLOT_COUNT, type SkillSlot } from '../core/ids';
import { MODS, RANK, SKILLS } from '../sim/tuning';
import type { Profile, StatId } from './items';
import { statText } from './item-gen';
import type { HeroStats } from './stats';
import { FULL } from './strength';
import type { StatTotals } from './stats-compute';

/** Bits inside HeroStats.skillMods[slot]. Bits repeat between slots and classes: always read them with their slot. */
export const SkillMod = {
  // Penitent
  thirdHitWave: 1 << 0, bleedEdge: 1 << 1, swiftRite: 1 << 2,
  twinWave: 1 << 0, emberground: 1 << 1, critDetonate: 1 << 2,
  widerNoose: 1 << 0, drag: 1 << 1, echo: 1 << 2,
  thornedWard: 1 << 0, cleansing: 1 << 1, bulwark: 1 << 2,
  fourthPulse: 1 << 0, sanctuary: 1 << 1, finalVerse: 1 << 2,
  emberTrail: 1 << 0, phaseStrike: 1 << 2,
  // Rimebinder
  splitShards: 1 << 0, deepChill: 1 << 1, pierce: 1 << 2,
  twinStar: 1 << 0, hungryStar: 1 << 1, shatterBurst: 1 << 2,
  widerGrasp: 1 << 0, brittle: 1 << 1, secondFrost: 1 << 2,
  mirrorShroud: 1 << 0, iceArmor: 1 << 1, frostNova: 1 << 2,
  longWinter: 1 << 0, blackIce: 1 << 1, devour: 1 << 2,
  frostStep: 1 << 0, decoy: 1 << 2,
  // both
  extraCharge: 1 << 1,
} as const;
export type SkillModId = keyof typeof SkillMod;

export type SkillNodeKind = 'hub' | 'mod' | 'passive';
export interface SkillNode {
  id: string;
  kind: SkillNodeKind;
  name: string;
  /** Skill the node belongs to; passives carry the slot of their section. */
  slot: SkillSlot;
  /** 0 = first hub. Gates count the points spent in earlier sections. */
  section: number;
  maxRank: number;
  /** Rank everybody has without spending a point: 1 for hubs, else 0. */
  freeRank: number;
  /** Node that must be owned first, and at which rank. Null = only the section gate counts. */
  parent: string | null;
  parentRank: number;
  /** Layout: x and y in -1..1, y grows downwards along the spine. */
  x: number;
  y: number;
  /** Mods: bit in HeroStats.skillMods[slot]. */
  bit: number;
  /** Passives: what one rank adds, times hero level when perLevel. */
  stat: StatId | null;
  value: number;
  perLevel: boolean;
}

/** Order of the hubs along the spine, and the points that must be spent above a section before it opens. */
export const SECTION_SLOTS: readonly SkillSlot[] = [Slot.Basic, Slot.Core, Slot.Evade, Slot.Tactical, Slot.Guard, Slot.Ultimate];
export const SECTION_GATES: readonly number[] = [0, 3, 7, 12, 18, 25];
const HUB_IDS = ['basic', 'core', 'evade', 'tactical', 'guard', 'ultimate'] as const;
/** Hub rank that unlocks the skill's modifiers. */
export const MOD_HUB_RANK = 2;
export const PASSIVE_RANKS = 3;
/** Extra skill points for every difficulty tier unlocked by a boss kill. */
export const POINTS_PER_TIER = 2;

interface PassiveSeed { id: string; name: string; stat: StatId; value: number; perLevel?: boolean }
interface TreeSeed {
  evadeName: string;
  /** x of every hub; they are evenly spaced in y. */
  hubX: readonly number[];
  /** Side the first section's modifiers fan out to; sections alternate. */
  firstSide: number;
  /** Per section: three modifiers in bit order. */
  mods: readonly (readonly (readonly [SkillModId, string])[])[];
  /** Per section: one on the spine and one on the branch behind it. */
  passives: readonly (readonly [PassiveSeed, PassiveSeed])[];
}

const SEEDS: Readonly<Record<number, TreeSeed>> = {
  [ClassId.Penitent]: {
    evadeName: 'Stumble of Grace',
    hubX: [-0.06, 0.24, -0.2, 0.3, -0.26, 0.08],
    firstSide: -1,
    mods: [
      [['thirdHitWave', 'Third Lash'], ['bleedEdge', 'Bleeding Edge'], ['swiftRite', 'Swift Rite']],
      [['twinWave', 'Twin Wave'], ['emberground', 'Emberground'], ['critDetonate', 'Judgement Spark']],
      [['emberTrail', 'Ember Trail'], ['extraCharge', 'Second Wind'], ['phaseStrike', 'Passing Blade']],
      [['widerNoose', 'Wider Noose'], ['drag', 'Drag'], ['echo', 'Second Drop']],
      [['thornedWard', 'Thorned Ward'], ['cleansing', 'Cleansing'], ['bulwark', 'Bulwark']],
      [['fourthPulse', 'Fourth Toll'], ['sanctuary', 'Holy Ground'], ['finalVerse', 'Final Verse']],
    ],
    passives: [
      [{ id: 'scarTissue', name: 'Scar Tissue', stat: 'hpPct', value: 0.03 }, { id: 'openVein', name: 'Open Vein', stat: 'bleedDamage', value: 0.08 }],
      [{ id: 'kindling', name: 'Kindling', stat: 'fireDamage', value: 0.06 }, { id: 'oldWounds', name: 'Old Wounds', stat: 'vulnerableDamage', value: 0.06 }],
      [{ id: 'barefootMile', name: 'Barefoot Mile', stat: 'moveSpeed', value: 0.02 }, { id: 'lightSleeper', name: 'Light Sleeper', stat: 'evadeCooldown', value: 0.05 }],
      [{ id: 'hangmansEye', name: "Hangman's Eye", stat: 'critChance', value: 0.015 }, { id: 'longSentence', name: 'Long Sentence', stat: 'cooldownReduction', value: 0.02 }],
      [{ id: 'rivetedFaith', name: 'Riveted Faith', stat: 'armor', value: 1.6, perLevel: true }, { id: 'sealedCasket', name: 'Sealed Casket', stat: 'barrierPower', value: 0.08 }],
      [{ id: 'hymnOfRuin', name: 'Hymn of Ruin', stat: 'damagePct', value: 0.05 }, { id: 'lastBreath', name: 'Last Breath', stat: 'critDamage', value: 0.1 }],
    ],
  },
  [ClassId.Rimebinder]: {
    evadeName: 'Drift',
    hubX: [0.14, -0.28, 0.18, -0.16, 0.3, -0.1],
    firstSide: 1,
    mods: [
      [['splitShards', 'Split Shards'], ['deepChill', 'Deep Chill'], ['pierce', 'Ice Needle']],
      [['twinStar', 'Twin Star'], ['hungryStar', 'Hungry Star'], ['shatterBurst', 'Shatterburst']],
      [['frostStep', 'Frost Step'], ['extraCharge', 'Second Drift'], ['decoy', 'Rime Decoy']],
      [['widerGrasp', 'Wider Grasp'], ['brittle', 'Brittle'], ['secondFrost', 'Second Frost']],
      [['mirrorShroud', 'Mirror Shroud'], ['iceArmor', 'Rime Shell'], ['frostNova', 'Breaking Shroud']],
      [['longWinter', 'Long Winter'], ['blackIce', 'Black Ice'], ['devour', 'Devour']],
    ],
    passives: [
      [{ id: 'numbFingers', name: 'Numb Fingers', stat: 'attackSpeed', value: 0.03 }, { id: 'frostbite', name: 'Frostbite', stat: 'frostDamage', value: 0.06 }],
      [{ id: 'deepReservoir', name: 'Deep Reservoir', stat: 'maxResource', value: 6 }, { id: 'starvingDark', name: 'Starving Dark', stat: 'shadowDamage', value: 0.08 }],
      [{ id: 'snowblind', name: 'Snowblind', stat: 'moveSpeed', value: 0.02 }, { id: 'thinIce', name: 'Thin Ice', stat: 'evadeCooldown', value: 0.05 }],
      [{ id: 'crackedMarrow', name: 'Cracked Marrow', stat: 'vulnerableDamage', value: 0.07 }, { id: 'stillWater', name: 'Still Water', stat: 'cooldownReduction', value: 0.02 }],
      [{ id: 'permafrost', name: 'Hard Frost', stat: 'armor', value: 1.3, perLevel: true }, { id: 'glacierSkin', name: 'Glacier Skin', stat: 'barrierPower', value: 0.08 }],
      [{ id: 'polarNight', name: 'Polar Night', stat: 'damagePct', value: 0.05 }, { id: 'coldCalculus', name: 'Cold Calculus', stat: 'critDamage', value: 0.1 }],
    ],
  },
};

/** Spine geometry: hubs run from top to bottom, modifiers fan to one side, passives sit between hubs and on the other side. */
const LAYOUT = {
  top: -0.9,
  hubStep: 0.318,
  /** The spine passive leans away from the straight line between two hubs. */
  spineLean: 0.07,
  branch: [0.32, -0.055],
  tail: 0.19,
} as const;
/** Offsets of three modifiers from their hub, x mirrored by the side. Every section uses another cluster, shifted per class. */
const FANS = [
  [[0.3, -0.08], [0.47, 0.01], [0.31, 0.1]],
  [[0.27, -0.11], [0.46, -0.05], [0.4, 0.07]],
  [[0.36, -0.06], [0.28, 0.04], [0.45, 0.11]],
  [[0.24, -0.1], [0.41, -0.02], [0.28, 0.08]],
  [[0.42, -0.09], [0.3, -0.01], [0.43, 0.09]],
  [[0.31, -0.1], [0.5, 0.03], [0.26, 0.09]],
] as const;

function buildTree(classId: number): SkillNode[] {
  const seed = SEEDS[classId]!;
  const nodes: SkillNode[] = [];
  const last = SECTION_SLOTS.length - 1;
  SECTION_SLOTS.forEach((slot, section) => {
    const side = section % 2 === 0 ? seed.firstSide : -seed.firstSide;
    const fan = FANS[(section + 2 * classId) % FANS.length]!;
    const hx = seed.hubX[section]!;
    const hy = LAYOUT.top + section * LAYOUT.hubStep;
    const shared = { slot, section, bit: 0, stat: null, value: 0, perLevel: false, freeRank: 0, parentRank: 0 };
    const hubId = HUB_IDS[section]!;
    const hubName = slot === Slot.Evade ? seed.evadeName : SKILLS[classId]!.find((s) => s.slot === slot)!.name;
    nodes.push({ ...shared, id: hubId, kind: 'hub', name: hubName, maxRank: RANK.max, freeRank: 1, parent: null, x: hx, y: hy });

    seed.mods[section]!.forEach(([id, name], i) => {
      const [dx, dy] = fan[i]!;
      nodes.push({ ...shared, id, kind: 'mod', name, maxRank: 1, parent: hubId, parentRank: MOD_HUB_RANK, x: hx + side * dx, y: hy + dy, bit: SkillMod[id] });
    });

    const nextX = section < last ? seed.hubX[section + 1]! : hx;
    const sx = (hx + nextX) / 2 + side * LAYOUT.spineLean;
    const sy = hy + (section < last ? LAYOUT.hubStep / 2 : LAYOUT.tail);
    seed.passives[section]!.forEach((p, i) => {
      const onSpine = i === 0;
      nodes.push({
        ...shared, id: p.id, kind: 'passive', name: p.name, maxRank: PASSIVE_RANKS,
        parent: onSpine ? null : seed.passives[section]![0].id, parentRank: onSpine ? 0 : 1,
        x: onSpine ? sx : sx - side * LAYOUT.branch[0], y: onSpine ? sy : sy + LAYOUT.branch[1],
        stat: p.stat, value: p.value, perLevel: p.perLevel ?? false,
      });
    });
  });
  return nodes;
}

/** Nodes per class, hubs first within their section. */
export const SKILL_TREES: Readonly<Record<number, readonly SkillNode[]>> = {
  [ClassId.Penitent]: buildTree(ClassId.Penitent),
  [ClassId.Rimebinder]: buildTree(ClassId.Rimebinder),
};
const NODE_BY_ID: Readonly<Record<number, ReadonlyMap<string, SkillNode>>> = {
  [ClassId.Penitent]: new Map(SKILL_TREES[ClassId.Penitent]!.map((n) => [n.id, n])),
  [ClassId.Rimebinder]: new Map(SKILL_TREES[ClassId.Rimebinder]!.map((n) => [n.id, n])),
};
export const skillNode = (classId: number, id: string): SkillNode | null => NODE_BY_ID[classId]?.get(id) ?? null;

/** Lines to draw, as node id pairs: the spine (hub, passive, hub ...) and every branch. */
export function skillEdges(classId: number): [string, string][] {
  const edges: [string, string][] = [];
  for (const n of SKILL_TREES[classId]!) {
    if (n.parent !== null) edges.push([n.parent, n.id]);
    else if (n.kind === 'passive') {
      edges.push([HUB_IDS[n.section]!, n.id]);
      const next = HUB_IDS[n.section + 1];
      if (next) edges.push([n.id, next]);
    }
  }
  return edges;
}

type Ranks = Readonly<Record<string, number>>;

/** Owned rank including the free one. */
export const nodeRank = (skills: Ranks, node: SkillNode): number => skills[node.id] ?? node.freeRank;

export function spentPoints(skills: Ranks, classId: number, beforeSection = Infinity): number {
  let sum = 0;
  for (const n of SKILL_TREES[classId]!) if (n.section < beforeSection) sum += nodeRank(skills, n) - n.freeRank;
  return sum;
}

/** One point per level plus the rewards for unlocked difficulty tiers. */
export const totalSkillPoints = (p: Profile): number => p.level + p.tierUnlocked * POINTS_PER_TIER;
export const freeSkillPoints = (p: Profile): number => totalSkillPoints(p) - spentPoints(p.skills[p.classId]!, p.classId);
/** Is the mark on the tree lit? A hero who has just woken has a point too, but no thought for it before his first level. */
export const pointCalls = (p: Profile): boolean => freeSkillPoints(p) > 0 && (p.level > 1 || p.strength === FULL);

/** Every rank in range, every parent owned, every used section open. The points budget is checked by the caller. */
function rulesHold(skills: Ranks, classId: number): boolean {
  let above = 0;
  for (let section = 0; section < SECTION_SLOTS.length; section++) {
    let spent = 0;
    for (const n of SKILL_TREES[classId]!) {
      if (n.section !== section) continue;
      const rank = nodeRank(skills, n);
      if (!Number.isInteger(rank) || rank < n.freeRank || rank > n.maxRank) return false;
      const used = rank - n.freeRank;
      if (used > 0 && n.parent !== null && nodeRank(skills, skillNode(classId, n.parent)!) < n.parentRank) return false;
      spent += used;
    }
    if (spent > 0 && above < SECTION_GATES[section]!) return false;
    above += spent;
  }
  return true;
}

/** True when the stored tree is legal for a budget of points. Unknown node ids make it illegal. */
export function validateSkills(skills: Ranks, classId: number, points: number): boolean {
  for (const id in skills) if (!skillNode(classId, id)) return false;
  return rulesHold(skills, classId) && spentPoints(skills, classId) <= points;
}

/** Why a point cannot be placed, for the tooltip. */
export type AllocateResult = 'ok' | 'unknown' | 'maxed' | 'gate' | 'path' | 'points';
export function canAllocateSkill(p: Profile, id: string): AllocateResult {
  const node = skillNode(p.classId, id);
  const skills = p.skills[p.classId]!;
  if (!node) return 'unknown';
  if (nodeRank(skills, node) >= node.maxRank) return 'maxed';
  if (spentPoints(skills, p.classId, node.section) < SECTION_GATES[node.section]!) return 'gate';
  if (node.parent !== null && nodeRank(skills, skillNode(p.classId, node.parent)!) < node.parentRank) return 'path';
  return freeSkillPoints(p) > 0 ? 'ok' : 'points';
}

export function allocateSkill(p: Profile, id: string): boolean {
  if (canAllocateSkill(p, id) !== 'ok') return false;
  const skills = p.skills[p.classId]!;
  skills[id] = nodeRank(skills, skillNode(p.classId, id)!) + 1;
  return true;
}

function setRank(skills: Record<string, number>, node: SkillNode, rank: number): void {
  if (rank <= node.freeRank) delete skills[node.id];
  else skills[node.id] = rank;
}

/** Takes one point back unless another node or a later section depends on it. */
export function refundSkill(p: Profile, id: string): boolean {
  const node = skillNode(p.classId, id);
  const skills = p.skills[p.classId]!;
  if (!node) return false;
  const rank = nodeRank(skills, node);
  if (rank <= node.freeRank) return false;
  setRank(skills, node, rank - 1);
  if (rulesHold(skills, p.classId)) return true;
  setRank(skills, node, rank);
  return false;
}

export function resetSkills(p: Profile): void {
  p.skills[p.classId] = {};
}

/** Adds passives to the totals and writes ranks and modifier bits. Allocation free. */
export function applySkills(skills: Ranks, classId: number, level: number, out: HeroStats, totals: StatTotals): void {
  for (let s = 0; s < SLOT_COUNT; s++) {
    out.skillRank[s] = 1;
    out.skillMods[s] = 0;
  }
  const nodes = SKILL_TREES[classId]!;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const rank = nodeRank(skills, n);
    if (n.kind === 'hub') out.skillRank[n.slot] = rank;
    else if (rank > 0 && n.stat !== null) totals[n.stat] += n.value * rank * (n.perLevel ? level : 1);
    else if (rank > 0) out.skillMods[n.slot]! |= n.bit;
  }
}

/** One decimal at most: 0.004 -> 0.4%. */
const pct = (v: number): string => `${Math.round(v * 1000) / 10}%`;
const M = MODS;
const MOD_TEXT: Readonly<Record<SkillModId, string>> = {
  thirdHitWave: `The third blow of Penance sends a wave ${M.thirdHitWave.length} m forward for ${pct(M.thirdHitWave.coef)} weapon damage.`,
  bleedEdge: `Penance opens wounds that bleed for ${pct(M.bleedEdge.coef)} weapon damage over ${M.bleedEdge.seconds} seconds. Its third blow tears them open: it always lands with full force on a bleeding enemy and collects all that the wounds still owe.`,
  swiftRite: `Each kill lets you attack ${pct(M.swiftRite.speed)} faster for ${M.swiftRite.seconds} seconds.`,
  twinWave: `A second fire wave follows the first for ${pct(M.twinWave.coef)} of its damage.`,
  emberground: `The wave leaves burning ground for ${M.emberground.seconds} seconds that deals ${pct(M.emberground.coef / M.emberground.tick)} weapon damage per second.`,
  critDetonate: `Critical strikes detonate the target: ${pct(M.critDetonate.coef)} weapon damage within ${M.critDetonate.radius} m.`,
  widerNoose: `Gallows Chains reach ${pct(M.widerNoose.radius)} wider.`,
  drag: `The chains drag their catch to your feet, stun ${M.drag.stun} seconds longer and leave them Exposed ${M.drag.vulnerable} second longer.`,
  echo: `The chains fall again after ${M.echo.delay} second for ${pct(M.echo.coef)} of their damage.`,
  thornedWard: `Attackers suffer ${pct(M.thornedWard.coef)} weapon damage while the ward holds.`,
  cleansing: `Reliquary Ward removes every ailment, heals ${pct(M.cleansing.heal)} of your life and quickens your step by ${pct(M.cleansing.move)}.`,
  bulwark: `The barrier of Reliquary Ward is ${pct(M.bulwark.barrier)} stronger.`,
  fourthPulse: `Requiem tolls a fourth time, ${M.fourthPulse.radius} m wide.`,
  sanctuary: `Leaves holy ground for ${M.sanctuary.seconds} seconds that heals ${pct(M.sanctuary.heal)} of your life per second.`,
  finalVerse: `The last pulse deals ${pct(M.finalVerse.bonus)} more damage to enemies below ${pct(M.finalVerse.below)} life, and every kill shortens Requiem's cooldown by ${M.finalVerse.cut} second, up to ${M.finalVerse.cutMax}.`,
  emberTrail: `Evade leaves embers for ${M.emberTrail.seconds} seconds that deal ${pct(M.emberTrail.coef / M.emberTrail.tick)} weapon damage per second.`,
  extraCharge: 'Evade holds one more charge.',
  phaseStrike: `Evading through enemies cuts them for ${pct(M.phaseStrike.coef)} weapon damage.`,
  splitShards: `Rime Shards throws ${M.splitShards.shots} more shards. Each deals ${pct(M.splitShards.share)} damage.`,
  deepChill: `Rime Shards chills ${pct(M.deepChill.power)} harder and ${M.deepChill.seconds} second longer.`,
  pierce: `Shards pass through ${M.pierce.targets} enemies.`,
  twinStar: `Casts a second star for ${pct(M.twinStar.coef)} of the damage.`,
  hungryStar: `The star drags in enemies within ${M.hungryStar.radius} m.`,
  shatterBurst: `The final burst deals ${pct(M.shatterBurst.bonus)} more damage to chilled and frozen enemies.`,
  widerGrasp: `Winter's Grasp reaches ${pct(M.widerGrasp.radius)} wider.`,
  brittle: `Frozen enemies take ${pct(M.brittle.bonus)} more damage and ${pct(M.brittle.critDamage)} more from critical strikes.`,
  secondFrost: `The ground freezes again after ${M.secondFrost.delay} seconds for ${pct(M.secondFrost.coef)} of the damage.`,
  mirrorShroud: `Missiles crawl inside the shroud and fly back for ${pct(M.mirrorShroud.coef)} weapon damage.`,
  iceArmor: `You take ${pct(M.iceArmor.reduction)} less damage while shrouded.`,
  frostNova: `When the shroud ends it bursts for ${pct(M.frostNova.coef)} weapon damage and freezes for ${M.frostNova.freeze} seconds.`,
  longWinter: `Starless Winter lasts ${M.longWinter.seconds} seconds longer.`,
  blackIce: `Enemies struck by the storm are Exposed for ${M.blackIce.vulnerable} seconds and freeze much sooner.`,
  devour: `The storm grows with every kill. It heals ${pct(M.devour.heal)} of your life per enemy struck and ${pct(M.devour.killHeal)} per kill.`,
  frostStep: `Evade leaves a frost burst: ${pct(M.frostStep.coef)} weapon damage within ${M.frostStep.radius} m, and a deep chill.`,
  decoy: `Evade leaves a rime effigy that lures enemies for ${M.decoy.seconds} seconds.`,
};

const HUB_TEXT: Readonly<Record<number, string>> = {
  [Slot.Guard]: `Each rank: +${pct(RANK.damage)} damage and +${pct(RANK.barrier)} barrier.`,
  [Slot.Evade]: `Each rank: evade recharges ${pct(RANK.evade)} faster.`,
};

/** Effect line of a node. Passives show the total at `rank` (at least one). */
export function skillText(node: SkillNode, rank: number, level: number): string {
  if (node.kind === 'mod') return MOD_TEXT[node.id as SkillModId];
  if (node.kind === 'hub') return HUB_TEXT[node.slot] ?? `Each rank: +${pct(RANK.damage)} damage.`;
  return statText(node.stat!, node.value * Math.max(1, rank) * (node.perLevel ? level : 1));
}
