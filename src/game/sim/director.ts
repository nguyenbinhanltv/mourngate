import type { LevelDef, SpawnGroup, SpawnMember } from '@/contracts/level';
import type { Place } from '../api';
import { CELL, TAU } from '../core/constants';
import { Ev } from '../core/events';
import { EnemyType, Life, Light, Tier } from '../core/ids';
import { dist2, yawOf } from '../core/math';
import { createWalls, rollAffixes, stepDungeonAffixes, stepWalls } from './affixes';
import { candlesStand, keeps, offerCandles, snuffCandles, stepCandles } from './candles';
import { clearWeb, createBossFight, startBoss, type BossFight } from './boss';
import { createPack, freeEnemy, spawnEnemy, type Pack } from './enemies';
import { freeHazard } from './hazards';
import { dropGlobe, dropLoot, dropMaterial, dropPotion } from './loot';
import { isOpen, lineOfSight, nearestOpen, sampleFlow, setGate, walkLine, type Vec2 } from './nav';
import { startNight, stepNight, type NightState } from './night';
import { AI, BOSS_RUSH, CANDLES, DIRECTOR, ENEMIES, WAVES } from './tuning';
import { clearWax } from './wax';
import { basinShare, leadHome, raiseWisp, stepWisps, wispHome, wispsHearDeath } from './wisps';
import { CONTRACT_GROUP, type World } from './world';

/**
 * Who appears when. In a campaign level or a dungeon the director wakes the spawn groups, opens gates, tracks zones and
 * objectives and stages the boss; in wave survival and boss rush it writes the script itself.
 */

/** Dormant = not in the world, Asleep = standing around, Awake = hunting (members may still be on their way), Dead. */
export const GroupState = { Dormant: 0, Asleep: 1, Awake: 2, Dead: 3 } as const;
/** Ids in Ev.Objective, in campaign order. */
export const Objective = { Courtyard: 0, LightTheWay: 1, Boss: 2, Waves: 3, BossRush: 4 } as const;
const OBJECTIVE_COUNT = 5;
/** The boss encounter: nobody there, the silence before, the fight, the fall. */
export const Encounter = { Waiting: 0, Silence: 1, Fight: 2, Fallen: 3 } as const;
export const ChestState = { None: 0, Closed: 1, Open: 2 } as const;
/** Ev.Toast ids the director uses; the texts live in ui/toasts.ts. */
export const Notice = {
  ZoneCleared: 0, GateOpened: 1, EliteSlain: 2, ChestOpened: 3, WaveCleared: 5, BossSlain: 6, Ambush: 7, GateSealed: 8, WaveStart: 10,
} as const;

/** A run, or the night before the first of them, which is none. */
export type DirectorMode = Place | 'night';

export interface DirectorState {
  readonly mode: DirectorMode;
  /** Owned by sim/night.ts, null on every other day. */
  readonly night: NightState | null;
  /** Extra strength of enemies in wave survival and boss rush. */
  enemyHp: number;
  enemyDamage: number;

  /** Per LevelDef.spawns: GroupState, next member to spawn, number of members, living members, seconds to the next one. */
  readonly groupState: Uint8Array;
  readonly groupNext: Int16Array;
  readonly groupSize: Int16Array;
  readonly groupAlive: Int16Array;
  readonly groupT: Float32Array;
  /** 1 while gate i is open. */
  readonly gateOpen: Uint8Array;

  /** Current Objective id or -1, and per id progress and goal (goal 0 = not part of this run). */
  objective: number;
  readonly progress: Int16Array;
  readonly goal: Int16Array;
  /** Groups that count for Objective.Courtyard: the packs of the snow zones, or in a dungeon without a boss its guardians. */
  readonly courtyard: Uint8Array;
  /** Braziers of Objective.LightTheWay; the views light the ones whose `lit` is 1. */
  readonly beacons: { count: number; x: Float32Array; z: Float32Array; lit: Uint8Array };

  /** Encounter state and seconds in it. */
  encounter: number;
  encounterT: number;
  /** Wave or boss round, 1-based; 0 before the first. Seconds to the next wave or round, 0 while one is running. */
  wave: number;
  breather: number;
  /** Members of the running wave that have not spawned yet, per EnemyType, elites among them, and seconds to the next burst. */
  readonly waveLeft: Int16Array;
  eliteLeft: number;
  waveTotal: number;
  burstT: number;
  stragglerT: number;

  /** 1 when the run is won. */
  victory: number;
  /** 1 when a wave or boss rush run ended with the hero's death. */
  over: number;
  /** Reward of a won run: ChestState, where it stands, and loot bursts still to come. */
  readonly chest: { state: number; x: number; z: number; left: number; t: number };

  toastT: number;
  frostT: number;
  stormT: number;
  readonly pack: Pack;
  readonly boss: BossFight;
  /** See affixes.ts. */
  readonly walls: Int16Array;
  /** Where the last boss fell. */
  readonly fallen: Vec2;
}

const at: Vec2 = { x: 0, z: 0 };
const HUNTED_TYPES = 4;

export function createDirector(level: LevelDef, mode: DirectorMode = 'campaign'): DirectorState {
  const n = level.spawns.length;
  const scripted = mode === 'waves' || mode === 'bossrush' || mode === 'night';
  const goal = new Int16Array(OBJECTIVE_COUNT);
  const courtyard = new Uint8Array(n);
  const groupSize = new Int16Array(n);
  const beacons = { count: 0, x: new Float32Array(DIRECTOR.beacons), z: new Float32Array(DIRECTOR.beacons), lit: new Uint8Array(DIRECTOR.beacons) };
  const guarded = mode === 'dungeon' && !level.boss;
  level.spawns.forEach((g, i) => {
    for (const m of g.members) groupSize[i] = groupSize[i]! + headcount(mode, g, m);
    if (groupSize[i] === 0) return;
    const counts = guarded
      ? level.gates.some((gate) => gate.sealsForBoss && gate.needs.includes(g.id))
      : level.zones[zoneAt(level, g.x, g.z)]?.mood === 'snow';
    if (counts) courtyard[i] = 1;
  });
  if (guarded && n > 0) courtyard[exitGuards(level)] = 1;
  if (mode === 'waves') goal[Objective.Waves] = 1;
  else if (mode === 'bossrush') goal[Objective.BossRush] = BOSS_RUSH.rounds;
  else if (mode !== 'yard' && mode !== 'night') {
    goal[Objective.Courtyard] = countOf(courtyard);
    for (const l of level.lights) {
      if (guarded || beacons.count === DIRECTOR.beacons) break;
      if (l.kind !== 'brazier' || level.zones[zoneAt(level, l.x, l.z)]?.mood !== 'crypt') continue;
      beacons.x[beacons.count] = l.x;
      beacons.z[beacons.count++] = l.z;
    }
    goal[Objective.LightTheWay] = beacons.count;
    goal[Objective.Boss] = level.boss ? 1 : 0;
  }
  return {
    mode, night: mode === 'night' ? startNight(level) : null, enemyHp: 1, enemyDamage: 1,
    groupState: new Uint8Array(n).fill(scripted ? GroupState.Dead : GroupState.Dormant),
    groupNext: new Int16Array(n), groupSize, groupAlive: new Int16Array(n), groupT: new Float32Array(n),
    gateOpen: Uint8Array.from(level.gates, (g) => (g.needs.length > 0 ? 0 : 1)),
    objective: -1, progress: new Int16Array(OBJECTIVE_COUNT), goal, courtyard, beacons,
    encounter: Encounter.Waiting, encounterT: 0,
    wave: 0, breather: mode === 'waves' ? WAVES.firstDelay : mode === 'bossrush' ? BOSS_RUSH.firstDelay : 0,
    waveLeft: new Int16Array(HUNTED_TYPES), eliteLeft: 0, waveTotal: 0, burstT: 0, stragglerT: 0,
    victory: 0, over: 0, chest: { state: ChestState.None, x: 0, z: 0, left: 0, t: 0 },
    toastT: 0, frostT: 0, stormT: 0,
    pack: createPack(), boss: createBossFight(), walls: createWalls(), fallen: { x: 0, z: 0 },
  };
}

/** How many bodies a member of a spawn group stands for. Champions and elites come as written. */
export function headcount(mode: DirectorMode, group: SpawnGroup, member: SpawnMember): number {
  if ((member.tier ?? Tier.Normal) !== Tier.Normal) return member.count;
  return Math.round(member.count * DIRECTOR.crowd[mode === 'campaign' ? group.mode : 'dungeon']);
}

/** The spawn group closest to the exit. */
function exitGuards(level: LevelDef): number {
  const exit = level.stations.find((s) => s.kind === 'exit') ?? level.heroSpawn;
  let best = 0;
  level.spawns.forEach((g, i) => {
    if (dist2(g.x, g.z, exit.x, exit.z) < dist2(level.spawns[best]!.x, level.spawns[best]!.z, exit.x, exit.z)) best = i;
  });
  return best;
}

function zoneAt(level: LevelDef, x: number, z: number): number {
  const cx = Math.floor((x - level.originX) / CELL);
  const cz = Math.floor((z - level.originZ) / CELL);
  return cx < 0 || cz < 0 || cx >= level.w || cz >= level.h ? NO_ZONE : level.zone[cz * level.w + cx]!;
}
const NO_ZONE = 255;

const toast = (w: World, id: number, b = 0, v = 0): void => w.events.push(Ev.Toast, id, b, w.hero.x, w.hero.z, 0, 0, v);

// ------------------------------------------------------------------------------------------------------------- step

export function stepDirector(w: World, dt: number): void {
  const d = w.director;
  if (d.night) return stepNight(w, d.night, dt);
  d.toastT -= dt;
  trackZone(w);
  stepWalls(w);
  stepDungeonAffixes(w, dt);
  if (d.mode === 'waves' || d.mode === 'bossrush') {
    if (w.hero.dead) d.over = 1;
    if (d.over) return;
    if (d.mode === 'waves') stepWaves(w, dt);
    else stepEncounter(w, dt);
  } else {
    stepGroups(w, dt);
    if (d.mode === 'dungeon') stepWisps(w);
    stepGates(w);
    stepBeacons(w);
    if (w.level.boss) stepEncounter(w, dt);
    else if (!d.victory && d.goal[Objective.Courtyard]! > 0 && d.progress[Objective.Courtyard] === d.goal[Objective.Courtyard]) {
      const exit = w.level.spawns[exitGuards(w.level)]!;
      place(w, exit.x, exit.z, exit.x, exit.z, DIRECTOR.chestRoom);
      win(w);
    }
  }
  stepChest(w, dt);
  stepObjectives(w);
}

/** Entering a zone for the first time also moves the place where the hero comes back. */
function trackZone(w: World): void {
  const h = w.hero;
  // A leap passes over places where nobody can stand up again.
  if (h.dead || h.y > 0) return;
  const zone = zoneAt(w.level, h.x, h.z);
  const first = w.tick <= 1;
  if (zone >= w.level.zones.length || (zone === w.zone && !first)) return;
  if (zone > w.zone) {
    w.respawn.x = h.x;
    w.respawn.z = h.z;
    w.respawn.yaw = h.yaw;
  }
  w.zone = zone;
  w.events.push(Ev.ZoneEnter, zone, 0, h.x, h.z);
}

// ----------------------------------------------------------------------------------------------------- spawn groups

/** Enemies without a group always hunt, those of a contract once it says so. */
export const groupAwake = (w: World, group: number): boolean =>
  group === CONTRACT_GROUP ? w.contract.awake === 1 : group < 0 || w.director.groupState[group]! >= GroupState.Awake;

export function wakeGroup(w: World, group: number): void {
  if (group >= 0) {
    if (w.director.groupState[group] === GroupState.Asleep) w.director.groupState[group] = GroupState.Awake;
  } else if (group === CONTRACT_GROUP && w.contract.bodies > 0) w.contract.awake = 1;
}

function stepGroups(w: World, dt: number): void {
  const d = w.director;
  const e = w.enemies;
  const { spawns } = w.level;
  d.groupAlive.fill(0);
  if (e.alive > 0) for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.group[i]! >= 0) d.groupAlive[e.group[i]!]!++;

  for (let g = 0; g < spawns.length; g++) {
    const def = spawns[g]!;
    const far = Math.sqrt(dist2(def.x, def.z, w.hero.x, w.hero.z));
    switch (d.groupState[g]) {
      case GroupState.Dormant:
        if (d.groupSize[g] === 0) d.groupState[g] = GroupState.Dead;
        else if (def.mode === 'ambush') {
          if (!noticed(w, def.x, def.z, def.trigger, far)) break;
          d.groupState[g] = GroupState.Awake;
          if (d.toastT <= 0) toast(w, Notice.Ambush);
          d.toastT = DIRECTOR.toastGap;
        } else if (far < def.trigger + DIRECTOR.placeAhead && e.alive + d.groupSize[g]! <= DIRECTOR.maxAlive) {
          while (d.groupNext[g]! < d.groupSize[g]! && spawnMember(w, g, false));
          d.groupState[g] = GroupState.Asleep;
        }
        break;
      case GroupState.Asleep:
        if (noticed(w, def.x, def.z, def.trigger, far)) d.groupState[g] = GroupState.Awake;
        else if (far > DIRECTOR.forgetAt) forget(w, g);
        break;
      case GroupState.Awake:
        if (d.groupNext[g]! < d.groupSize[g]!) {
          d.groupT[g] = d.groupT[g]! - dt;
          if (d.groupT[g]! > 0 || e.alive >= DIRECTOR.maxAlive || !spawnMember(w, g, true)) break;
          d.groupT[g] = DIRECTOR.ambushGap;
        } else if (d.groupAlive[g] === 0) {
          d.groupState[g] = GroupState.Dead;
          if (d.mode === 'dungeon') raiseWisp(w);
        }
        break;
    }
  }
}

/** True when the hero, `far` metres away, is within `trigger` metres of sleepers at (x, z) and the walk to him is not much longer. */
export function noticed(w: World, x: number, z: number, trigger: number, far: number): boolean {
  if (w.hero.dead || far >= trigger) return false;
  const walk = sampleFlow(w.nav, x, z, at);
  return walk >= 0 && walk <= trigger * DIRECTOR.walkShare;
}

/** Puts a sleeping group back where it came from; nobody saw it. */
function forget(w: World, g: number): void {
  const e = w.enemies;
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.group[i] === g) freeEnemy(w, i);
  w.director.groupState[g] = GroupState.Dormant;
  w.director.groupNext[g] = 0;
}

/** Spawns the next member of a group. False when the pool is full. */
function spawnMember(w: World, g: number, ambush: boolean): boolean {
  const d = w.director;
  const def = w.level.spawns[g]!;
  const k = d.groupNext[g]!;
  let m = 0;
  for (let left = k; left >= headcount(d.mode, def, def.members[m]!); m++) left -= headcount(d.mode, def, def.members[m]!);
  const { type, tier = Tier.Normal } = def.members[m]!;
  // Sunflower layout: even spacing for any number of members, the first ones in the middle.
  const a = k * GOLDEN_ANGLE + g;
  const r = def.spread * Math.sqrt((k + 0.5) / d.groupSize[g]!);
  place(w, def.x, def.z, def.x + Math.sin(a) * r, def.z + Math.cos(a) * r, ENEMIES[type]!.radius);
  if (spawnEnemy(w, type, at.x, at.z, tier, rollAffixes(w.rng, tier, w.tier.index), g, ambush) < 0) return false;
  d.groupNext[g] = k + 1;
  return true;
}
const GOLDEN_ANGLE = 2.399963;

/** Free ground near (x, z) that can be walked to from the anchor (ax, az), into `out`. */
export function place(w: World, ax: number, az: number, x: number, z: number, r: number, out: Vec2 = at): void {
  for (let share = 1; share > 0.15; share -= 0.2) {
    out.x = ax + (x - ax) * share;
    out.z = az + (z - az) * share;
    if (isOpen(w.nav, out.x, out.z, r) && walkLine(w.nav, ax, az, out.x, out.z, AI.shotRadius)) return;
  }
  out.x = ax;
  out.z = az;
  nearestOpen(w.nav, ax, az, r, out);
}

/** Random free ground between two distances from a point, in sight of it, into `out`. On every side of it, or only within `wide` radians from `yaw` on. */
export function findSpot(w: World, x: number, z: number, from: number, to: number, r: number, out: Vec2, yaw = 0, wide = TAU): boolean {
  for (let tries = 0; tries < SPOT_TRIES; tries++) {
    const a = yaw + w.rng.range(0, wide);
    const d = w.rng.range(from, to);
    out.x = x + Math.sin(a) * d;
    out.z = z + Math.cos(a) * d;
    if (isOpen(w.nav, out.x, out.z, r) && lineOfSight(w.nav, x, z, out.x, out.z) && sampleFlow(w.nav, out.x, out.z, reach) >= 0) return true;
  }
  return false;
}
const SPOT_TRIES = 12;
const reach: Vec2 = { x: 0, z: 0 };

/** First step of every corpse. A death wakes the rest of a sleeping group. */
export function noteDeath(w: World, i: number): void {
  const group = w.enemies.group[i]!;
  wakeGroup(w, group);
  wispsHearDeath(w, i);
  if (w.enemies.tier[i] === Tier.Elite && group >= 0) toast(w, Notice.EliteSlain);
}

// ------------------------------------------------------------------------------------------------ gates, objectives

function moveGate(w: World, g: number, open: boolean): void {
  const d = w.director;
  if ((d.gateOpen[g] === 1) === open) return;
  d.gateOpen[g] = open ? 1 : 0;
  setGate(w.nav, g, open);
  w.events.push(Ev.Gate, g, open ? 1 : 0, w.level.gates[g]!.x, w.level.gates[g]!.z);
}

function stepGates(w: World): void {
  const d = w.director;
  const { gates } = w.level;
  for (let g = 0; g < gates.length; g++) {
    if (d.gateOpen[g] || (gates[g]!.sealsForBoss && sealed(d)) || !needsMet(w, g)) continue;
    moveGate(w, g, true);
    toast(w, Notice.GateOpened);
  }
}

export const bossUp = (d: DirectorState): boolean => d.encounter === Encounter.Silence || d.encounter === Encounter.Fight;
const sealed = (d: DirectorState): boolean => bossUp(d) || (d.encounter === Encounter.Fallen && d.encounterT < DIRECTOR.sealsOpenAfter);

function needsMet(w: World, g: number): boolean {
  const { needs } = w.level.gates[g]!;
  const { spawns } = w.level;
  for (let n = 0; n < needs.length; n++) {
    for (let s = 0; s < spawns.length; s++) if (spawns[s]!.id === needs[n] && w.director.groupState[s] !== GroupState.Dead) return false;
  }
  return true;
}

function stepBeacons(w: World): void {
  const { beacons } = w.director;
  const h = w.hero;
  if (h.dead) return;
  for (let k = 0; k < beacons.count; k++) {
    if (beacons.lit[k] || dist2(h.x, h.z, beacons.x[k]!, beacons.z[k]!) > DIRECTOR.beaconReach * DIRECTOR.beaconReach) continue;
    beacons.lit[k] = 1;
    w.events.push(Ev.Objective, Objective.LightTheWay, k + 1, beacons.x[k]!, beacons.z[k]!, 0, 0, countOf(beacons.lit), beacons.count);
  }
}

function countOf(marks: Uint8Array): number {
  let n = 0;
  for (let k = 0; k < marks.length; k++) n += marks[k]!;
  return n;
}

/** Keeps progress up to date and moves on to the first objective that is not done. */
function stepObjectives(w: World): void {
  const d = w.director;
  const { progress, goal } = d;
  if (d.mode === 'waves') setProgress(w, Objective.Waves, d.wave);
  else if (d.mode === 'bossrush') setProgress(w, Objective.BossRush, bossUp(d) ? d.wave - 1 : d.wave);
  else {
    let cleared = 0;
    for (let g = 0; g < d.courtyard.length; g++) if (d.courtyard[g] && d.groupState[g] === GroupState.Dead) cleared++;
    setProgress(w, Objective.Courtyard, cleared);
    progress[Objective.LightTheWay] = countOf(d.beacons.lit);
    setProgress(w, Objective.Boss, d.encounter === Encounter.Fallen ? 1 : 0);
  }
  // Whoever stands before the boss is done with the way there. Waves never end.
  let current = goal[Objective.Boss]! > 0 && d.encounter !== Encounter.Waiting ? Objective.Boss : 0;
  while (current < OBJECTIVE_COUNT && (goal[current] === 0 || (progress[current]! >= goal[current]! && current !== Objective.Waves))) current++;
  if (current === OBJECTIVE_COUNT) current = -1;
  if (current === d.objective) return;
  if (d.objective >= 0 && d.objective < Objective.Boss && progress[d.objective]! >= goal[d.objective]!) {
    const xp = DIRECTOR.objectiveXp * ENEMIES[EnemyType.Husk]!.xp * w.tier.xp;
    w.run.xp += xp;
    toast(w, Notice.ZoneCleared, 0, xp);
  }
  d.objective = current;
  if (current >= 0) w.events.push(Ev.Objective, current, 0, w.hero.x, w.hero.z, 0, 0, progress[current], goal[current]);
}

function setProgress(w: World, id: number, value: number): void {
  const d = w.director;
  if (d.progress[id] === value || d.goal[id] === 0) return;
  d.progress[id] = value;
  w.events.push(Ev.Objective, id, 0, w.hero.x, w.hero.z, 0, 0, value, d.goal[id]);
}

// ------------------------------------------------------------------------------------------------- boss encounter

function stepEncounter(w: World, dt: number): void {
  const d = w.director;
  const boss = w.level.boss!;
  const h = w.hero;
  d.encounterT += dt;
  switch (d.encounter) {
    case Encounter.Waiting: {
      const inside = boss.arenaRadius - DIRECTOR.arenaInset;
      d.breather -= dt;
      if (h.dead || d.breather > 0) break;
      // In a boss rush there is nowhere else to be.
      if (d.mode !== 'bossrush' && dist2(h.x, h.z, boss.x, boss.z) > inside * inside) break;
      sealArena(w, true);
      if (d.mode === 'bossrush') beginRound(w);
      turnTo(d, Encounter.Silence);
      break;
    }
    case Encounter.Silence: {
      if (d.encounterT < DIRECTOR.bossDelay) break;
      const round = d.mode === 'bossrush' ? BOSS_RUSH.order[d.wave - 1] : undefined;
      const type = boss.type ?? round?.type ?? EnemyType.Boss;
      place(w, boss.x, boss.z, boss.x, boss.z, ENEMIES[type]!.radius);
      const i = startBoss(w, at.x, at.z, boss.arenaRadius, round?.affix ?? 0, type);
      if (i < 0) break;
      w.enemies.maxHp[i] = w.enemies.hp[i] = w.enemies.maxHp[i]! * basinShare(w.wisps.set);
      turnTo(d, Encounter.Fight);
      break;
    }
    case Encounter.Fight:
      if (w.enemies.life[w.boss] !== Life.Alive) {
        d.fallen.x = w.enemies.x[w.boss]!;
        d.fallen.z = w.enemies.z[w.boss]!;
        toast(w, Notice.BossSlain, w.enemies.type[w.boss]!);
        w.boss = -1;
        turnTo(d, Encounter.Fallen);
      } else if (h.dead && h.stateT + dt >= h.stateDur) resetEncounter(w);
      break;
    case Encounter.Fallen:
      if (sealed(d)) break;
      sealArena(w, false);
      if (d.mode === 'bossrush' && d.wave < BOSS_RUSH.rounds) {
        d.breather = BOSS_RUSH.breather;
        turnTo(d, Encounter.Waiting);
      } else if (!d.victory && d.encounterT >= DIRECTOR.chestAfter) {
        if (!besideCorpse(w, d.fallen.x, d.fallen.z)) place(w, boss.x, boss.z, boss.x, boss.z, DIRECTOR.chestRoom);
        win(w);
      }
      break;
  }
}

function turnTo(d: DirectorState, encounter: number): void {
  d.encounter = encounter;
  d.encounterT = 0;
}

function sealArena(w: World, shut: boolean): void {
  const { gates } = w.level;
  let moved = false;
  for (let g = 0; g < gates.length; g++) {
    if (!gates[g]!.sealsForBoss || (w.director.gateOpen[g] === 0) === shut) continue;
    moveGate(w, g, !shut);
    moved = true;
  }
  if (moved && shut) toast(w, Notice.GateSealed);
}

/** The hero fell: the boss and his mourners go back into the water and the way in is open again. */
function resetEncounter(w: World): void {
  const e = w.enemies;
  freeEnemy(w, w.boss);
  w.boss = -1;
  clearWeb(w.director.boss);
  clearWax(w);
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive && e.group[i]! < 0) freeEnemy(w, i);
  for (let k = 0; k < w.hazards.cap; k++) if (w.hazards.active[k] && w.hazards.team[k] === 1) freeHazard(w, k);
  turnTo(w.director, Encounter.Waiting);
  sealArena(w, false);
}

function beginRound(w: World): void {
  const d = w.director;
  if (d.wave > 0) clearCorpses(w);
  d.wave++;
  d.enemyHp = BOSS_RUSH.hp ** (d.wave - 1);
  d.enemyDamage = BOSS_RUSH.damage ** (d.wave - 1);
  toast(w, Notice.WaveStart, d.wave);
  if (d.wave > 1) comfort(w, BOSS_RUSH.globes, BOSS_RUSH.potions);
}

/** Boss corpses stay for good otherwise. */
function clearCorpses(w: World): void {
  const e = w.enemies;
  for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Dying && e.tier[i] === Tier.Boss) freeEnemy(w, i);
}

/** Health globes and potions for the breather between two rounds. */
function comfort(w: World, globes: number, potions: number): void {
  for (let k = 0; k < globes + potions; k++) {
    if (!findSpot(w, w.hero.x, w.hero.z, 2, 5, w.hero.radius, at)) continue;
    if (k < globes) dropGlobe(w, at.x, at.z, k);
    else dropPotion(w, at.x, at.z, k);
  }
}

/** The run is won: the reward lands at `at`. */
function win(w: World): void {
  const { chest } = w.director;
  w.director.victory = 1;
  chest.state = ChestState.Closed;
  chest.x = at.x;
  chest.z = at.z;
}

/** Room for the chest where the corpse of a boss does not hide it, on the hero's side but not on his head, into `at`. */
function besideCorpse(w: World, x: number, z: number): boolean {
  const h = w.hero;
  const towards = yawOf(h.x - x, h.z - z);
  for (let d = DIRECTOR.chestFrom; d <= DIRECTOR.chestTo; d++) {
    for (let k = 0; k < CHEST_TURNS * 2; k++) {
      const a = towards + ((k & 1 ? -1 : 1) * ((k + 1) >> 1) * Math.PI) / CHEST_TURNS;
      at.x = x + Math.sin(a) * d;
      at.z = z + Math.cos(a) * d;
      if (dist2(at.x, at.z, h.x, h.z) < DIRECTOR.chestFromHero * DIRECTOR.chestFromHero || !isOpen(w.nav, at.x, at.z, DIRECTOR.chestRoom)) continue;
      if (clearOfStations(w, at) && sampleFlow(w.nav, at.x, at.z, reach) >= 0) return true;
    }
  }
  return false;
}
const CHEST_TURNS = 12;

function clearOfStations(w: World, p: Vec2): boolean {
  const { stations } = w.level;
  for (let k = 0; k < stations.length; k++) if (dist2(p.x, p.z, stations[k]!.x, stations[k]!.z) < DIRECTOR.chestFromStation * DIRECTOR.chestFromStation) return false;
  return true;
}

function stepChest(w: World, dt: number): void {
  const { chest } = w.director;
  const h = w.hero;
  if (chest.state === ChestState.Closed && !h.dead && dist2(h.x, h.z, chest.x, chest.z) < DIRECTOR.chestReach * DIRECTOR.chestReach) {
    chest.state = ChestState.Open;
    chest.left = DIRECTOR.chestBursts + w.contract.owedBursts + leadHome(w);
    chest.t = 0;
    toast(w, Notice.ChestOpened);
  }
  if (chest.left <= 0) return;
  chest.t -= dt;
  if (chest.t > 0) return;
  chest.t += DIRECTOR.chestGap;
  chest.left--;
  dropLoot(w, chest.x, chest.z, Tier.Elite, w.stats.magicFind);
  wispHome(w, chest.x, chest.z);
  // The ringers pay with the first one.
  const { owedSigils, owedAsh } = w.contract;
  if (owedSigils > 0) dropMaterial(w, chest.x, chest.z, true, owedSigils);
  if (owedAsh > 0) dropMaterial(w, chest.x, chest.z, false, owedAsh);
  w.contract.owedSigils = w.contract.owedAsh = 0;
}

// ----------------------------------------------------------------------------------------------------- wave survival

function stepWaves(w: World, dt: number): void {
  const d = w.director;
  if (d.breather > 0) {
    d.breather -= dt;
    if (stepCandles(w, dt)) d.breather = CANDLES.rest;
    if (d.breather <= 0) beginWave(w);
    return;
  }
  const waiting = stillToCome(d);
  const { alive } = w.enemies;
  if (waiting > 0) {
    d.burstT -= dt;
    if (d.burstT <= 0 && alive < aliveLimit(d.wave)) burst(w, aliveLimit(d.wave) - alive);
    return;
  }
  d.stragglerT = alive <= WAVES.stragglers ? d.stragglerT + dt : 0;
  if (alive > 0 && d.stragglerT < WAVES.stragglerSeconds) return;
  const xp = WAVES.xp * d.wave * ENEMIES[EnemyType.Husk]!.xp * w.tier.xp;
  w.run.xp += xp;
  toast(w, Notice.WaveCleared, d.wave, xp);
  comfort(w, WAVES.globes, keeps(w, Light.Midwife) ? 0 : WAVES.potions);
  d.breather = d.wave % CANDLES.every === 0 && offerCandles(w) ? CANDLES.seconds : WAVES.breather;
}

const aliveLimit = (wave: number): number => Math.min(DIRECTOR.maxAlive, WAVES.alive + WAVES.aliveStep * (wave - 1));

function stillToCome(d: DirectorState): number {
  let n = 0;
  for (let t = 0; t < HUNTED_TYPES; t++) n += d.waveLeft[t]!;
  return n;
}

/** Spends the points of the next wave. */
function beginWave(w: World): void {
  const d = w.director;
  const wave = ++d.wave;
  if (candlesStand(w)) snuffCandles(w);
  d.breather = 0;
  d.burstT = 0;
  d.stragglerT = 0;
  d.enemyHp = WAVES.firstHp * WAVES.hp ** (wave - 1) * (keeps(w, Light.Almoner) ? CANDLES.almoner.theirs : 1);
  d.enemyDamage = WAVES.firstDamage * WAVES.damage ** (wave - 1) * (keeps(w, Light.Smith) ? CANDLES.smith.theirs : 1);
  let purse = (WAVES.purse + WAVES.purseStep * (wave - 1)) * WAVES.purseGrowth ** (wave - 1) * (keeps(w, Light.Gravedigger) ? CANDLES.gravedigger.more : 1);
  d.waveLeft.fill(0);
  while (purse >= WAVES.price[EnemyType.Husk]) {
    const type = pickType(w, wave, purse);
    d.waveLeft[type]!++;
    purse -= WAVES.price[type]!;
  }
  d.eliteLeft = wave % WAVES.eliteEvery === 0 ? Math.min(WAVES.elitesMax, 1 + Math.floor(wave / WAVES.elitesPer)) : 0;
  if (keeps(w, Light.Hangman)) d.eliteLeft += CANDLES.hangman.elites;
  d.waveTotal = stillToCome(d);
  toast(w, Notice.WaveStart, wave);
}

/** A type that has already joined and that the purse can pay, by weight. */
function pickType(w: World, wave: number, purse: number): number {
  let sum = 0;
  for (let t = 0; t < HUNTED_TYPES; t++) if (wave >= WAVES.from[t]! && purse >= WAVES.price[t]!) sum += WAVES.weight[t]!;
  let roll = w.rng.next() * sum;
  for (let t = 0; t < HUNTED_TYPES; t++) {
    if (wave < WAVES.from[t]! || purse < WAVES.price[t]!) continue;
    roll -= WAVES.weight[t]!;
    if (roll < 0) return t;
  }
  return EnemyType.Husk;
}

/** A pack climbs out somewhere around the hero. */
function burst(w: World, room: number): void {
  const d = w.director;
  d.burstT = WAVES.burstGap;
  if (!findSpot(w, w.hero.x, w.hero.z, WAVES.ringMin, WAVES.ringMax, ENEMIES[EnemyType.Hauler]!.radius, anchor)) {
    d.burstT = 0;
    return;
  }
  const size = Math.min(room, w.rng.int(WAVES.burstMin, WAVES.burstMax));
  for (let k = 0; k < size; k++) {
    const type = nextType(d);
    if (type < 0) return;
    let tier: number = Tier.Normal;
    if (d.eliteLeft > 0 && type !== EnemyType.Husk) {
      tier = Tier.Elite;
      d.eliteLeft--;
    } else if (d.wave >= WAVES.championFrom && w.rng.chance(WAVES.championChance * (keeps(w, Light.Lamplighter) ? CANDLES.lamplighter.champions : 1))) tier = Tier.Champion;
    const a = k * GOLDEN_ANGLE + d.wave;
    const r = WAVES.spread * Math.sqrt((k + 0.5) / size);
    place(w, anchor.x, anchor.z, anchor.x + Math.sin(a) * r, anchor.z + Math.cos(a) * r, ENEMIES[type]!.radius);
    if (spawnEnemy(w, type, at.x, at.z, tier, rollAffixes(w.rng, tier, w.tier.index), -1, true) < 0) return;
    d.waveLeft[type]!--;
  }
}
const anchor: Vec2 = { x: 0, z: 0 };

/** The type with the most members still waiting, so a wave stays mixed to its end. */
function nextType(d: DirectorState): number {
  let best = -1;
  for (let t = 0; t < HUNTED_TYPES; t++) if (d.waveLeft[t]! > 0 && (best < 0 || d.waveLeft[t]! > d.waveLeft[best]!)) best = t;
  return best;
}
