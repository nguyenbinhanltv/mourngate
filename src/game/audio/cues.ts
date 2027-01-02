import type { AudioCategory, AudioCue } from '@/contracts/audio-manifest';
import type { ZoneMood } from '@/contracts/level';
import { BreakableKind, ClassId, DamageType, ENEMY_TYPE_COUNT, EnemyType, HazardKind, LootKind, ProjectileKind, Reaction, Slot, WaxBeat } from '../core/ids';
import { ENEMIES, WRIGHT_AI } from '../sim/tuning';

/**
 * Every sound of the game with its mix data. scripts/bake-audio.ts writes these rows (plus the files) to
 * public/assets/audio/audio-manifest.json; the engine takes files and mix values from the manifest and falls back to
 * this table and synth.ts when it is missing. After changing a number here run `pnpm tsx scripts/bake-audio.ts --manifest`.
 */
export type CueGroup = 'core' | 'penitent' | 'rimebinder' | 'boss' | 'wax' | 'bed' | 'voice';

export interface CueDef extends Omit<AudioCue, 'files' | 'source' | 'prompt' | 'text' | 'voice'> {
  variations: number;
  channels: 1 | 2;
  /** 0..100. A new sound may only steal a voice with a lower score. */
  priority: number;
  /** Lowers music and ambience while it sounds: depth dB, hold s, release s. */
  duck?: readonly [db: number, hold: number, release: number];
  /**
   * Marks a sound that says "move": dB it stands over its place in the mix. It passes by the crowd on a bus of its own, and
   * the crowd steps back while it sounds.
   */
  warns?: number;
  /** Decides when the engine decodes it ahead of time. */
  group: CueGroup;
}

/** All music shares one clock: 80 bpm, 4/4, so a bar is exactly 144000 samples at 48 kHz. */
export const BAR = 3;
export const MUSIC_BARS = 8;
/** Loop files carry this much of their own period before and after the loop region, so codec padding never reaches the seam. */
export const LOOP_GUARD = 0.1;

const DEFAULTS: Record<AudioCategory, Omit<CueDef, 'id' | 'volumeDb'>> = {
  hero: { category: 'hero', cooldownMs: 50, maxConcurrent: 3, pitchJitter: 0.05, spatial: false, variations: 1, channels: 1, priority: 70, group: 'core' },
  impact: { category: 'impact', cooldownMs: 24, maxConcurrent: 4, pitchJitter: 0.065, spatial: true, variations: 3, channels: 1, priority: 40, group: 'core' },
  enemy: { category: 'enemy', cooldownMs: 90, maxConcurrent: 3, pitchJitter: 0.08, spatial: true, variations: 3, channels: 1, priority: 35, group: 'core' },
  boss: { category: 'boss', cooldownMs: 180, maxConcurrent: 2, pitchJitter: 0.02, spatial: true, variations: 1, channels: 1, priority: 90, group: 'boss' },
  ui: { category: 'ui', cooldownMs: 40, maxConcurrent: 2, pitchJitter: 0.015, spatial: false, variations: 1, channels: 1, priority: 80, group: 'core' },
  loot: { category: 'loot', cooldownMs: 45, maxConcurrent: 4, pitchJitter: 0.02, spatial: true, variations: 1, channels: 1, priority: 50, group: 'core' },
  ambience: { category: 'ambience', cooldownMs: 1000, maxConcurrent: 1, pitchJitter: 0.06, spatial: true, variations: 1, channels: 1, priority: 10, group: 'bed' },
  music: { category: 'music', cooldownMs: 0, maxConcurrent: 1, pitchJitter: 0, spatial: false, variations: 1, channels: 2, priority: 100, group: 'bed' },
  voice: { category: 'voice', cooldownMs: 1500, maxConcurrent: 1, pitchJitter: 0, spatial: false, variations: 1, channels: 1, priority: 95, group: 'voice' },
};

const cue = (id: string, category: AudioCategory, volumeDb: number, over: Partial<CueDef> = {}): CueDef => ({ ...DEFAULTS[category], id, volumeDb, ...over });
const loop = (id: string, category: 'music' | 'ambience', volumeDb: number, durationSec = BAR * MUSIC_BARS): CueDef =>
  cue(id, category, volumeDb, { loop: true, durationSec, spatial: false, channels: 2, pitchJitter: 0, cooldownMs: 0 });
const skill = (cls: 'penitent' | 'rimebinder', id: string, volumeDb: number, over: Partial<CueDef> = {}): CueDef =>
  cue(`skill.${id}`, 'hero', volumeDb, { group: cls, variations: 2, pitchJitter: 0.03, ...over });
/** The four sounds every enemy type has. */
const creature = (type: string, windup: number, attack: number, voice: number, death: number, over: Partial<CueDef> = {}): CueDef[] => [
  cue(`enemy.${type}.windup`, 'enemy', windup, { maxConcurrent: 2, priority: 45, ...over }),
  cue(`enemy.${type}.attack`, 'enemy', attack, { priority: 38, ...over }),
  cue(`enemy.${type}.voice`, 'enemy', voice, { cooldownMs: 700, maxConcurrent: 2, pitchJitter: 0.1, priority: 20, ...over }),
  cue(`enemy.${type}.death`, 'enemy', death, { cooldownMs: 55, pitchJitter: 0.1, priority: 42, ...over }),
];
const voice = (id: string, volumeDb: number): CueDef => cue(`voice.${id}`, 'voice', volumeDb, { duck: [-7, 2.2, 1] });

export const CUES: readonly CueDef[] = [
  // Hero body
  cue('hero.swing1', 'hero', -13, { variations: 3, group: 'penitent' }),
  cue('hero.swing2', 'hero', -13, { variations: 3, group: 'penitent' }),
  cue('hero.swing3', 'hero', -10, { variations: 3, group: 'penitent' }),
  cue('hero.evade', 'hero', -12, { variations: 3 }),
  cue('hero.potion', 'hero', -11),
  cue('hero.hurt', 'hero', -8, { variations: 3, cooldownMs: 220, maxConcurrent: 2, priority: 78 }),
  cue('hero.block', 'hero', -9, { variations: 3, cooldownMs: 90, priority: 72 }),
  cue('hero.heartbeat', 'hero', -10, { pitchJitter: 0, maxConcurrent: 1, cooldownMs: 500, priority: 74 }),
  cue('hero.death', 'hero', -4, { channels: 2, pitchJitter: 0, maxConcurrent: 1, priority: 99, duck: [-14, 2.4, 2.5] }),
  cue('hero.respawn', 'hero', -8, { channels: 2, pitchJitter: 0, maxConcurrent: 1 }),
  cue('hero.levelup', 'hero', -5, { channels: 2, pitchJitter: 0, maxConcurrent: 1, priority: 92, duck: [-6, 1.6, 1.5] }),
  cue('step.snow', 'hero', -24, { variations: 4, cooldownMs: 120, pitchJitter: 0.08, priority: 15 }),
  cue('step.stone', 'hero', -25, { variations: 4, cooldownMs: 120, pitchJitter: 0.08, priority: 15 }),
  cue('step.wet', 'hero', -24, { variations: 4, cooldownMs: 120, pitchJitter: 0.08, priority: 15 }),

  // Skills: cast = anticipation, impact = connect, aftermath = tail
  skill('penitent', 'cindercleave.cast', -10),
  skill('penitent', 'cindercleave.impact', -5, { variations: 3, spatial: true, duck: [-3, 0.12, 0.4] }),
  skill('penitent', 'cindercleave.aftermath', -15, { spatial: true, priority: 30 }),
  skill('penitent', 'gallowschains.cast', -11),
  skill('penitent', 'gallowschains.impact', -5, { spatial: true, duck: [-3, 0.15, 0.5] }),
  skill('penitent', 'gallowschains.aftermath', -15, { spatial: true, priority: 30 }),
  skill('penitent', 'reliquaryward.cast', -11, { variations: 1 }),
  skill('penitent', 'reliquaryward.impact', -7),
  skill('penitent', 'reliquaryward.aftermath', -13, { variations: 1 }),
  skill('penitent', 'requiem.cast', -6, { variations: 1, channels: 2, duck: [-6, 0.7, 0.6] }),
  skill('penitent', 'requiem.impact', -2, { variations: 1, channels: 2, maxConcurrent: 3, priority: 94, duck: [-9, 0.35, 1] }),
  skill('penitent', 'requiem.aftermath', -8, { variations: 1, channels: 2 }),
  skill('penitent', 'changeofvow.cast', -9),
  skill('rimebinder', 'rimeshards.cast', -14, { variations: 3 }),
  skill('rimebinder', 'rimeshards.impact', -12, { variations: 4, spatial: true, pitchJitter: 0.08 }),
  skill('rimebinder', 'hollowstar.cast', -10),
  skill('rimebinder', 'hollowstar.impact', -5, { spatial: true, duck: [-3, 0.15, 0.5] }),
  skill('rimebinder', 'hollowstar.aftermath', -15, { spatial: true, priority: 30 }),
  skill('rimebinder', 'wintersgrasp.cast', -11),
  skill('rimebinder', 'wintersgrasp.impact', -5, { spatial: true, duck: [-3, 0.15, 0.5] }),
  skill('rimebinder', 'wintersgrasp.aftermath', -15, { spatial: true, priority: 30 }),
  skill('rimebinder', 'shroudoffrost.cast', -11, { variations: 1 }),
  skill('rimebinder', 'shroudoffrost.impact', -8),
  skill('rimebinder', 'starlesswinter.cast', -6, { variations: 1, channels: 2, duck: [-6, 0.6, 0.6] }),
  skill('rimebinder', 'starlesswinter.impact', -7, { variations: 1, channels: 2, maxConcurrent: 1, priority: 93, duck: [-5, 5, 1.5] }),
  skill('rimebinder', 'starlesswinter.aftermath', -9, { variations: 1, channels: 2 }),
  skill('rimebinder', 'umbralveil.cast', -9),

  // Impacts by material, then layers by damage type and weight
  cue('impact.flesh', 'impact', -9, { variations: 4 }),
  cue('impact.bone', 'impact', -9, { variations: 4 }),
  cue('impact.metal', 'impact', -11, { variations: 4 }),
  cue('impact.stone', 'impact', -11, { variations: 4 }),
  cue('impact.wax', 'impact', -11),
  cue('impact.crit', 'impact', -9, { cooldownMs: 70, maxConcurrent: 2, priority: 55 }),
  cue('impact.heavy', 'impact', -5, { cooldownMs: 90, maxConcurrent: 2, priority: 60, duck: [-3, 0.1, 0.35] }),
  cue('impact.holy', 'impact', -14, { cooldownMs: 60, maxConcurrent: 2 }),
  cue('impact.fire', 'impact', -13, { cooldownMs: 60, maxConcurrent: 2 }),
  cue('impact.frost', 'impact', -14, { cooldownMs: 60, maxConcurrent: 2 }),
  cue('impact.shadow', 'impact', -13, { cooldownMs: 60, maxConcurrent: 2 }),

  // Enemies
  ...creature('husk', -15, -14, -19, -11),
  ...creature('votary', -15, -14, -19, -12),
  ...creature('hauler', -10, -5, -14, -6),
  ...creature('oathbound', -15, -13, -19, -11),
  cue('enemy.hauler.sweep', 'enemy', -9, { variations: 2, priority: 45 }),
  cue('enemy.emerge', 'enemy', -13, { cooldownMs: 140 }),
  cue('enemy.elite', 'enemy', -8, { variations: 2, cooldownMs: 1200, maxConcurrent: 1, priority: 65, duck: [-4, 0.8, 1] }),

  // The wax of the undervaults, loaded where it lies. What the hero does to it he hears; what the floor does by itself is
  // silent, but for the heap that rises: it passes by the crowd, because it happens behind him.
  cue('step.wax', 'hero', -24, { variations: 4, cooldownMs: 120, pitchJitter: 0.08, priority: 16, group: 'wax' }),
  cue('impact.tallow', 'impact', -10, { group: 'wax' }),
  cue('wax.out', 'impact', -12, { cooldownMs: 60, priority: 56, group: 'wax' }),
  cue('wax.set', 'impact', -15, { cooldownMs: 60, maxConcurrent: 2, priority: 44, group: 'wax' }),
  cue('wax.thaw', 'impact', -17, { variations: 2, cooldownMs: 90, maxConcurrent: 2, group: 'wax' }),
  cue('wax.shatter', 'impact', -11, { cooldownMs: 50, priority: 54, group: 'wax' }),
  cue('wax.merge', 'enemy', -12, { variations: 2, cooldownMs: 250, maxConcurrent: 2, pitchJitter: 0.04, priority: 84, warns: 7, duck: [-3, 0.7, 0.5], group: 'wax' }),
  cue('wax.rise', 'enemy', -9, { variations: 2, cooldownMs: 250, maxConcurrent: 2, priority: 66, group: 'wax' }),
  ...creature('taperling', -16, -16, -21, -14, { group: 'wax' }),
  ...creature('clot', -9, -5, -14, -7, { variations: 2, group: 'wax' }),

  // Ground danger
  cue('telegraph.warn', 'enemy', -16, { variations: 2, cooldownMs: 130, maxConcurrent: 2, pitchJitter: 0.02, priority: 85, warns: 14, duck: [-4, 0.2, 0.3] }),
  cue('telegraph.boss', 'boss', -11, { variations: 2, cooldownMs: 250, group: 'core', warns: 9, duck: [-4, 0.25, 0.3] }),
  cue('hazard.explosion', 'enemy', -7, { cooldownMs: 60, priority: 62, duck: [-3, 0.1, 0.4] }),
  cue('hazard.frost', 'enemy', -9, { variations: 2, cooldownMs: 60, priority: 58 }),
  cue('hazard.fire', 'enemy', -12, { variations: 2, priority: 48 }),
  cue('hazard.poison', 'enemy', -13, { variations: 2, priority: 48 }),
  cue('hazard.lightning', 'enemy', -8, { cooldownMs: 60, priority: 62 }),
  cue('hazard.wall', 'enemy', -11, { variations: 2, priority: 48 }),
  cue('reaction.shatter', 'impact', -7, { variations: 2, cooldownMs: 70, maxConcurrent: 3, priority: 64 }),
  cue('reaction.thermal', 'impact', -9, { variations: 2, cooldownMs: 70, maxConcurrent: 2, priority: 64 }),
  cue('reaction.hemorrhage', 'impact', -9, { variations: 2, cooldownMs: 70, maxConcurrent: 2, priority: 64 }),
  cue('reaction.detonate', 'impact', -6, { variations: 2, cooldownMs: 70, maxConcurrent: 3, priority: 64, duck: [-3, 0.1, 0.4] }),

  // The Drowned Cantor
  cue('boss.intro', 'boss', -2, { channels: 2, spatial: false, maxConcurrent: 1, priority: 97, duck: [-16, 2.6, 1.2] }),
  cue('boss.windup', 'boss', -8, { variations: 2 }),
  cue('boss.sweep', 'boss', -5, { variations: 2, duck: [-4, 0.2, 0.6] }),
  cue('boss.slam', 'boss', -1, { variations: 2, priority: 94, duck: [-8, 0.35, 1] }),
  cue('boss.toll', 'boss', -2, { variations: 2, priority: 94, duck: [-8, 0.9, 1.6] }),
  cue('boss.chains', 'boss', -5, { variations: 2, duck: [-4, 0.25, 0.7] }),
  cue('boss.charge', 'boss', -4, { duck: [-5, 0.5, 0.8] }),
  cue('boss.roar', 'boss', -3, { variations: 2, duck: [-7, 0.9, 1.2] }),
  cue('boss.cinder', 'boss', -8, { variations: 3, cooldownMs: 70, maxConcurrent: 4, priority: 70 }),
  cue('boss.phase', 'boss', -1, { channels: 2, spatial: false, maxConcurrent: 1, priority: 97, duck: [-14, 1.4, 1.2] }),
  cue('boss.stagger', 'boss', -2, { spatial: false, maxConcurrent: 1, priority: 96, duck: [-9, 0.8, 1.4] }),
  cue('boss.death', 'boss', -1, { channels: 2, spatial: false, maxConcurrent: 1, priority: 98, duck: [-24, 5, 4] }),

  // Wystan: iron, cord, planks and wax. He throws a nail every 0.9 s, so what comes with each of them is short and leaves room.
  cue('wright.windup', 'boss', -11, { variations: 2, cooldownMs: 500, maxConcurrent: 1, priority: 72 }),
  cue('wright.nail', 'boss', -6, { variations: 3, priority: 88, duck: [-3, 0.1, 0.35] }),
  cue('wright.deep', 'boss', -7, { variations: 2, priority: 88, duck: [-3, 0.1, 0.35] }),
  cue('wright.reel', 'boss', -5, { maxConcurrent: 1, priority: 92, duck: [-5, 0.9, 0.5] }),
  cue('wright.pull', 'boss', -2, { variations: 2, priority: 94, duck: [-8, 0.3, 0.9] }),
  cue('wright.bound', 'boss', -2, { spatial: false, maxConcurrent: 1, priority: 96, duck: [-9, 0.9, 1.2] }),
  cue('wright.lid', 'boss', -1, { variations: 2, priority: 94, duck: [-8, 0.4, 1] }),
  cue('wright.wax', 'boss', -6, { duck: [-4, 0.3, 0.7] }),
  cue('wright.run', 'boss', -5, { variations: 2, duck: [-4, 0.5, 0.5] }),

  // Loot. Rarity goes from a dull knock to a choir.
  cue('loot.drop.common', 'loot', -20, { variations: 2, priority: 22 }),
  cue('loot.drop.magic', 'loot', -15, { variations: 2, priority: 40 }),
  cue('loot.drop.rare', 'loot', -12, { variations: 2 }),
  cue('loot.drop.legendary', 'loot', -4, { cooldownMs: 200, maxConcurrent: 2, pitchJitter: 0, priority: 91, duck: [-8, 1.2, 1.5] }),
  cue('loot.drop.unique', 'loot', -3, { cooldownMs: 200, maxConcurrent: 2, pitchJitter: 0, priority: 92, duck: [-10, 1.6, 2] }),
  cue('loot.pickup', 'loot', -14, { spatial: false, variations: 2, priority: 60 }),
  cue('loot.gold.drop', 'loot', -20, { variations: 3, priority: 22 }),
  cue('loot.gold', 'loot', -17, { spatial: false, variations: 3, cooldownMs: 60, pitchJitter: 0.05, priority: 45 }),
  cue('loot.globe', 'loot', -12, { spatial: false, variations: 2, cooldownMs: 120, priority: 62 }),
  cue('loot.material', 'loot', -16, { spatial: false, variations: 2 }),

  // World
  cue('break.urn', 'impact', -12),
  cue('break.crate', 'impact', -12),
  cue('break.barrel', 'impact', -11),
  cue('gate.open', 'impact', -7, { variations: 1, cooldownMs: 400, maxConcurrent: 2, pitchJitter: 0.02, priority: 75 }),
  cue('gate.close', 'impact', -5, { variations: 1, cooldownMs: 400, maxConcurrent: 2, pitchJitter: 0.02, priority: 75, duck: [-4, 0.4, 0.8] }),

  // Standing bells. A rule may toll three times a second, so its toll is short; its own pitch tells which bell it is.
  cue('bell.wake', 'impact', -7, { variations: 1, channels: 2, spatial: false, cooldownMs: 600, maxConcurrent: 3, pitchJitter: 0, priority: 93, duck: [-5, 1, 1.4] }),
  cue('bell.toll', 'impact', -10, { variations: 2, cooldownMs: 70, maxConcurrent: 3, pitchJitter: 0.012, priority: 60 }),
  cue('bell.last', 'ui', -15, { cooldownMs: 400, maxConcurrent: 1, pitchJitter: 0, priority: 86 }),
  cue('bell.end', 'ui', -11, { cooldownMs: 600, maxConcurrent: 1, pitchJitter: 0, priority: 88 }),

  // Interface
  cue('ui.open', 'ui', -15),
  cue('ui.close', 'ui', -17),
  cue('ui.click', 'ui', -18, { variations: 2 }),
  cue('ui.hover', 'ui', -29, { variations: 2, priority: 5 }),
  cue('ui.move', 'ui', -18, { variations: 2 }),
  cue('ui.equip', 'ui', -13, { variations: 2 }),
  cue('ui.unequip', 'ui', -16),
  cue('ui.error', 'ui', -15),
  cue('ui.denied', 'ui', -19, { cooldownMs: 350, maxConcurrent: 1 }),
  cue('ui.ready', 'ui', -21, { cooldownMs: 120 }),
  cue('ui.skill', 'ui', -11),
  cue('ui.salvage', 'ui', -12, { variations: 2, cooldownMs: 90 }),
  cue('ui.upgrade', 'ui', -9),
  cue('ui.reroll', 'ui', -12),
  cue('ui.objective', 'ui', -9, { channels: 2, duck: [-4, 0.8, 1] }),
  cue('ui.zone', 'ui', -8, { channels: 2, maxConcurrent: 1, cooldownMs: 2000, duck: [-5, 1.4, 1.6] }),
  cue('ui.shrine', 'ui', -8, { channels: 2, duck: [-5, 1, 1.4] }),

  // Beds and the rare sounds inside them. Periods differ from the music so the pair never repeats in step.
  loop('ambience.snow', 'ambience', -6, 28),
  loop('ambience.crypt', 'ambience', -8, 26),
  loop('ambience.boss', 'ambience', -7, 27),
  cue('ambience.bell', 'ambience', -19, { variations: 2, cooldownMs: 8000 }),
  cue('ambience.gust', 'ambience', -17, { variations: 2 }),
  cue('ambience.drip', 'ambience', -22, { variations: 3, cooldownMs: 300 }),
  cue('ambience.groan', 'ambience', -19, { variations: 2, cooldownMs: 6000 }),

  // Score: stems on one clock, stacked by music.ts
  loop('music.snow', 'music', -6),
  loop('music.crypt', 'music', -6),
  loop('music.sanctum', 'music', -6),
  loop('music.combat.low', 'music', -4),
  loop('music.combat.high', 'music', -5),
  loop('music.boss.1', 'music', -3),
  loop('music.boss.2', 'music', -2.5),
  loop('music.boss.3', 'music', -2),
  cue('music.victory', 'music', -4),
  cue('music.defeat', 'music', -6),

  // Spoken lines; the words are in scripts/audio-prompts.ts
  voice('cantor.intro', -2),
  voice('cantor.phase2', -2),
  voice('cantor.phase3', -2),
  voice('cantor.death', -3),
  voice('cantor.triumph', -3),
  voice('smith.greet', -8),
  voice('keeper.greet', -9),
  voice('pilgrim.warning', -8),
];

const INDEX = new Map(CUES.map((c, i) => [c.id, i]));
/** Index into CUES, or -1. `playUi('open')` and `playUi('ui.open')` both work. */
export const cueIndex = (id: string): number => INDEX.get(id) ?? INDEX.get(`ui.${id}`) ?? -1;

/** Tables below are built once at load, so a typo in an id fails at start instead of being silent in the game. */
const need = (id: string): number => {
  const i = INDEX.get(id);
  if (i === undefined) throw new Error(`audio: unknown cue ${id}`);
  return i;
};
const table = (size: number, entries: readonly (readonly [number, string])[]): Int16Array => {
  const out = new Int16Array(size).fill(-1);
  for (const [k, id] of entries) out[k] = need(id);
  return out;
};

export const Q = {
  evade: need('hero.evade'), potion: need('hero.potion'), hurt: need('hero.hurt'), block: need('hero.block'), heartbeat: need('hero.heartbeat'),
  heroDeath: need('hero.death'), respawn: need('hero.respawn'), levelUp: need('hero.levelup'),
  crit: need('impact.crit'), heavy: need('impact.heavy'), stone: need('impact.stone'),
  emerge: need('enemy.emerge'), elite: need('enemy.elite'), warn: need('telegraph.warn'), warnBoss: need('telegraph.boss'),
  bossStagger: need('boss.stagger'), bossRoar: need('boss.roar'), bossCinder: need('boss.cinder'),
  nailDeeper: need('wright.deep'), bound: need('wright.bound'), run: need('wright.run'),
  ownNail: need('hazard.wall'), nail: need('wright.nail'), lid: need('wright.lid'), reel: need('wright.reel'), pull: need('wright.pull'),
  goldDrop: need('loot.gold.drop'), pickup: need('loot.pickup'), gold: need('loot.gold'), globe: need('loot.globe'),
  gateOpen: need('gate.open'), gateClose: need('gate.close'), denied: need('ui.denied'), zone: need('ui.zone'), objective: need('ui.objective'), shrine: need('ui.shrine'),
  stepWax: need('step.wax'), waxRise: need('wax.rise'),
  bellWake: need('bell.wake'), bellToll: need('bell.toll'), bellLast: need('bell.last'), bellEnd: need('bell.end'),
  wardEnds: need('skill.reliquaryward.aftermath'), victory: need('music.victory'), defeat: need('music.defeat'),
} as const;

/**
 * Speed and loudness of a toll by BellRule, from the weakest to the strongest (`tollStrength`): each bell has its own note.
 * The more of the dead are let go at once, the deeper and louder their toll. The one across the water is deeper and
 * louder the farther apart two blows fall.
 */
export const TOLL_RATE = [[1, 0.7], [1.12, 1.12], [0.84, 0.84], [1.5, 1.22]] as const;
export const TOLL_GAIN = [[0.45, 1.4], [1, 1], [1, 1], [0.6, 1]] as const;
/** The same strike, high and short, when he has gathered all of the dead he has room for: higher than any toll, so that it is taken for none. */
export const ALL_THERE = { rate: 1.75, gain: 1.2 } as const;
/** Speed and loudness of the tap with 1, 2 and 3 seconds left: it sinks and swells, or nobody hears it in a fight. */
export const LAST_RATE = [0.88, 0.94, 1] as const;
export const LAST_GAIN = [2, 1.7, 1.4] as const;

/** Loudness and speed of the strokes in the night (Ev.Toll): one far away, as low as the last of them, and the three that come down to it. They ring over a fight of 30 bodies, so they are far louder than a standing bell. */
export const STROKES = [[0.9, 0.6], [2.2, 0.8], [2.5, 0.7], [3, 0.6]] as const;
/** Seconds from the last of them to his own fall: first the bell is heard. */
export const FALL_AFTER = 0.3;

/** What a contract borrows from the Coffinwright, by ContractKind: his sounds are loaded in his own yard only. Here they are softer. */
export const CONTRACT_SOUNDS: readonly (readonly number[])[] = [[], [Q.nail, Q.lid], [Q.reel, Q.pull], [Q.lid]];
export const CONTRACT_GAIN = 0.6;
/** The nail of The Last Measure and its cord, loudness and speed. Not his own sounds: they are loaded in his yard only, and hush the music. */
export const OWN_NAIL = { drive: [0.55, 1.35], pull: [1, 0.72] } as const;
/** One far stroke with the words of the ringers: seconds into the level, when the title card has gone. */
export const SUMMONS = { at: 5.6, gain: 0.5, rate: 0.6 } as const;

/** The lines of a great enemy. -1: nobody has recorded it, and the words only stand on the screen (ui/boss-words.ts). */
export interface BossVoice {
  intro: number;
  phase2: number;
  phase3: number;
  death: number;
  triumph: number;
  bound: number;
}
const speaker = (who: string): BossVoice => {
  const line = (id: string): number => cueIndex(`voice.${who}.${id}`);
  return { intro: line('intro'), phase2: line('phase2'), phase3: line('phase3'), death: line('death'), triumph: line('triumph'), bound: line('bound') };
};
export const VOICES: Readonly<Record<number, BossVoice>> = { [EnemyType.Boss]: speaker('cantor'), [EnemyType.Wright]: speaker('wright') };

/** Sounds and the seconds after which each begins. */
export type Scene = readonly (readonly [cue: number, after: number])[];
/** How a great enemy rises, changes its phase, and falls after the sound in DEATH. */
export const SCENES: Readonly<Record<number, { rise: Scene; phase: Scene; fall: Scene }>> = {
  [EnemyType.Boss]: { rise: [[need('boss.intro'), 0]], phase: [[need('boss.phase'), 0]], fall: [] },
  // He climbs out with his box on his back; at the end he lies down in it and closes the lid.
  [EnemyType.Wright]: {
    rise: [[need('wright.reel'), 0.9], [need('wright.lid'), 1.95], [need('boss.roar'), 2.05]],
    // A knock from inside, then the lid bursts at the high point of the clip.
    phase: [[need('wright.lid'), 0], [need('boss.roar'), 0.91], [need('wright.wax'), 0.94]],
    fall: WRIGHT_AI.deathShakes.map((after) => [need('wright.lid'), after] as const),
  },
};

const S = 8;
export const SWING = table(3, [[0, 'hero.swing1'], [1, 'hero.swing2'], [2, 'hero.swing3']]);
/** By class * 8 + slot. */
export const CAST = table(2 * S, [
  [ClassId.Penitent * S + Slot.Core, 'skill.cindercleave.cast'], [ClassId.Penitent * S + Slot.Tactical, 'skill.gallowschains.cast'],
  [ClassId.Penitent * S + Slot.Guard, 'skill.reliquaryward.cast'], [ClassId.Penitent * S + Slot.Ultimate, 'skill.requiem.cast'],
  [ClassId.Penitent * S + Slot.Swap, 'skill.changeofvow.cast'],
  [ClassId.Rimebinder * S + Slot.Basic, 'skill.rimeshards.cast'], [ClassId.Rimebinder * S + Slot.Core, 'skill.hollowstar.cast'],
  [ClassId.Rimebinder * S + Slot.Tactical, 'skill.wintersgrasp.cast'], [ClassId.Rimebinder * S + Slot.Guard, 'skill.shroudoffrost.cast'],
  [ClassId.Rimebinder * S + Slot.Ultimate, 'skill.starlesswinter.cast'], [ClassId.Rimebinder * S + Slot.Swap, 'skill.umbralveil.cast'],
]);
export const LAND = table(2 * S, [
  [ClassId.Penitent * S + Slot.Core, 'skill.cindercleave.impact'], [ClassId.Penitent * S + Slot.Tactical, 'skill.gallowschains.impact'],
  [ClassId.Penitent * S + Slot.Guard, 'skill.reliquaryward.impact'], [ClassId.Penitent * S + Slot.Ultimate, 'skill.requiem.impact'],
  // Evades that strike (skill mods)
  [ClassId.Penitent * S + Slot.Evade, 'impact.holy'], [ClassId.Rimebinder * S + Slot.Evade, 'impact.frost'],
  [ClassId.Rimebinder * S + Slot.Core, 'skill.hollowstar.impact'], [ClassId.Rimebinder * S + Slot.Tactical, 'skill.wintersgrasp.impact'],
  [ClassId.Rimebinder * S + Slot.Guard, 'skill.shroudoffrost.impact'], [ClassId.Rimebinder * S + Slot.Ultimate, 'skill.starlesswinter.impact'],
]);
export const TAIL = table(2 * S, [
  [ClassId.Penitent * S + Slot.Core, 'skill.cindercleave.aftermath'], [ClassId.Penitent * S + Slot.Tactical, 'skill.gallowschains.aftermath'],
  [ClassId.Penitent * S + Slot.Ultimate, 'skill.requiem.aftermath'],
  [ClassId.Rimebinder * S + Slot.Core, 'skill.hollowstar.aftermath'], [ClassId.Rimebinder * S + Slot.Tactical, 'skill.wintersgrasp.aftermath'],
  [ClassId.Rimebinder * S + Slot.Ultimate, 'skill.starlesswinter.aftermath'],
]);
/** Seconds from the impact event to its tail. The storm tail waits for the storm. */
export const TAIL_DELAY = 0.12;
export const STORM_SECONDS = 6;

export const MATERIAL = table(ENEMY_TYPE_COUNT, [
  [EnemyType.Husk, 'impact.flesh'], [EnemyType.Votary, 'impact.flesh'], [EnemyType.Hauler, 'impact.bone'], [EnemyType.Oathbound, 'impact.metal'], [EnemyType.Boss, 'impact.metal'],
  [EnemyType.Wright, 'impact.bone'], [EnemyType.Puppet, 'impact.flesh'], [EnemyType.Taperling, 'impact.wax'], [EnemyType.Clot, 'impact.tallow'],
]);
export const ELEMENT = table(8, [
  [DamageType.Holy, 'impact.holy'], [DamageType.Fire, 'impact.fire'], [DamageType.Frost, 'impact.frost'], [DamageType.Shadow, 'impact.shadow'],
]);
export const DEATH = table(ENEMY_TYPE_COUNT, [
  [EnemyType.Husk, 'enemy.husk.death'], [EnemyType.Votary, 'enemy.votary.death'], [EnemyType.Hauler, 'enemy.hauler.death'],
  [EnemyType.Oathbound, 'enemy.oathbound.death'], [EnemyType.Boss, 'boss.death'], [EnemyType.Wright, 'wright.bound'],
  [EnemyType.Taperling, 'enemy.taperling.death'], [EnemyType.Clot, 'enemy.clot.death'],
]);
export const VOICE = table(ENEMY_TYPE_COUNT, [
  [EnemyType.Husk, 'enemy.husk.voice'], [EnemyType.Votary, 'enemy.votary.voice'], [EnemyType.Hauler, 'enemy.hauler.voice'], [EnemyType.Oathbound, 'enemy.oathbound.voice'],
  [EnemyType.Taperling, 'enemy.taperling.voice'], [EnemyType.Clot, 'enemy.clot.voice'],
]);
/** By WaxBeat. What the floor does by itself is silent, but for the heap that rises. */
export const WAX_SOUND = table(5, [[WaxBeat.Off, 'wax.shatter'], [WaxBeat.Soft, 'wax.thaw'], [WaxBeat.Set, 'wax.set'], [WaxBeat.Out, 'wax.out'], [WaxBeat.Merge, 'wax.merge']]);
/** Seconds after the merge at which the heap has its first breath: the wax boils alone before. */
export const RISE_AFTER = 0.72;

/** `type.attack` ids of sim/tuning.ts to [wind-up, landing]. Attacks without a row use the first two sounds of the type. */
const ATTACKS: Readonly<Record<string, readonly [string, string]>> = {
  'hauler.sweep': ['enemy.hauler.windup', 'enemy.hauler.sweep'],
  'hauler.charge': ['enemy.hauler.windup', 'enemy.hauler.sweep'],
  'cantor.sweep': ['boss.windup', 'boss.sweep'],
  'cantor.bellslam': ['boss.windup', 'boss.slam'],
  'cantor.chainline': ['boss.windup', 'boss.chains'],
  'cantor.toll': ['boss.roar', 'boss.toll'],
  'cantor.mourners': ['boss.roar', 'enemy.emerge'],
  'cantor.cinderrain': ['boss.roar', 'boss.cinder'],
  'cantor.charge': ['boss.windup', 'boss.charge'],
  'wright.nail': ['wright.windup', 'enemy.hauler.sweep'],
  'wright.cord': ['wright.reel', 'wright.pull'],
  'wright.maul': ['wright.windup', 'boss.sweep'],
  'wright.lidfall': ['wright.windup', 'wright.lid'],
  'wright.seal': ['wright.windup', 'wright.wax'],
  'wright.walkcord': ['wright.reel', 'wright.run'],
};
export const MAX_ATTACKS = 16;
const attackTable = (which: 0 | 1): Int16Array => {
  const out = new Int16Array(ENEMY_TYPE_COUNT * MAX_ATTACKS).fill(-1);
  for (const [type, def] of Object.entries(ENEMIES)) {
    def.attacks.slice(0, MAX_ATTACKS).forEach((a, i) => {
      const fallback = def.id === 'cantor' ? ['boss.windup', 'boss.sweep'] : [`enemy.${def.id}.windup`, `enemy.${def.id}.attack`];
      out[Number(type) * MAX_ATTACKS + i] = need((ATTACKS[`${def.id}.${a.id}`] ?? fallback)[which]!);
    });
  }
  return out;
};
/** By enemy type * MAX_ATTACKS + attack id. */
export const WINDUP = attackTable(0);
export const ATTACK = attackTable(1);

export const HAZARD = table(24, [
  [HazardKind.MortarRed, 'hazard.explosion'], [HazardKind.RingRed, 'hazard.explosion'], [HazardKind.VolatileOrb, 'hazard.explosion'], [HazardKind.FrostBomb, 'hazard.frost'], [HazardKind.FirePatch, 'hazard.fire'],
  [HazardKind.PoisonPool, 'hazard.poison'], [HazardKind.LightningMark, 'hazard.lightning'], [HazardKind.WardWall, 'hazard.wall'], [HazardKind.BellToll, 'boss.toll'],
  [HazardKind.HeroPillar, 'impact.holy'], [HazardKind.CoffinNail, 'wright.nail'],
]);
/** Shots leaving the hand. The hero's are covered by the cast sounds. */
export const SHOT = table(8, [[ProjectileKind.WaxOrb, 'enemy.votary.attack'], [ProjectileKind.BoneSpear, 'enemy.oathbound.attack'], [ProjectileKind.BossOrb, 'boss.cinder']]);
export const SHOT_HIT = table(8, [
  [ProjectileKind.WaxOrb, 'impact.wax'], [ProjectileKind.BoneSpear, 'impact.bone'], [ProjectileKind.FrostShard, 'skill.rimeshards.impact'], [ProjectileKind.HolyLance, 'impact.holy'],
  [ProjectileKind.Ember, 'impact.fire'], [ProjectileKind.BossOrb, 'boss.cinder'], [ProjectileKind.FrostOrb, 'impact.frost'],
]);
export const REACTION = table(4, [
  [Reaction.Shatter, 'reaction.shatter'], [Reaction.Thermal, 'reaction.thermal'], [Reaction.Hemorrhage, 'reaction.hemorrhage'], [Reaction.Detonate, 'reaction.detonate'],
]);
export const DROP = table(5, [[0, 'loot.drop.common'], [1, 'loot.drop.magic'], [2, 'loot.drop.rare'], [3, 'loot.drop.legendary'], [4, 'loot.drop.unique']]);
export const PICKUP = table(5, [
  [LootKind.Gold, 'loot.gold'], [LootKind.HealthGlobe, 'loot.globe'], [LootKind.Item, 'loot.pickup'], [LootKind.Material, 'loot.material'], [LootKind.Potion, 'loot.pickup'],
]);
export const BREAK = table(3, [[BreakableKind.Urn, 'break.urn'], [BreakableKind.Crate, 'break.crate'], [BreakableKind.Barrel, 'break.barrel']]);

export interface MoodSounds {
  step: number;
  bed: number;
  /** Rare sounds of the place: cue and mean seconds between two of them. */
  rare: readonly { cue: number; every: number }[];
}
export const MOODS: Readonly<Record<ZoneMood, MoodSounds>> = {
  snow: { step: need('step.snow'), bed: need('ambience.snow'), rare: [{ cue: need('ambience.gust'), every: 13 }, { cue: need('ambience.bell'), every: 47 }] },
  crypt: { step: need('step.stone'), bed: need('ambience.crypt'), rare: [{ cue: need('ambience.drip'), every: 5 }, { cue: need('ambience.groan'), every: 31 }, { cue: need('ambience.bell'), every: 71 }] },
  boss: { step: need('step.wet'), bed: need('ambience.boss'), rare: [{ cue: need('ambience.drip'), every: 4 }, { cue: need('ambience.groan'), every: 23 }] },
};
