import { FIXED_DT } from '@/game/core/constants';
import { Ev, type GameEvent } from '@/game/core/events';
import { createBot, type Bot } from '@/game/sim/bot';
import { createNight, isOver } from '@/game/sim/night';
import { stepWorld } from '@/game/sim/step';
import { createInput, type World } from '@/game/sim/world';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { newcomer } from '@/game/systems/profile';
import { computeStats } from '@/game/systems/stats-compute';
import { createStats } from '@/game/systems/stats';
import { applyDifficulty } from '@/game/systems/tiers';

const level = buildMourngate();
const stats = createStats();

/** The world of the night as the game makes it for somebody new. */
export function nightWorld(classId: number, seed: number): World {
  const p = newcomer();
  p.classId = classId;
  computeStats(p, stats);
  const w = createNight(level, stats, classId, seed);
  applyDifficulty(w.tier, 0, p.level, 0);
  return w;
}

/** Nothing is done. */
export const idle: Bot = (_, out) => void (out.held = out.pressed = out.moveX = out.moveZ = 0);

/** Plays it to its end, or for `limit` seconds. `watch` sees the world after every step, and the events of it. */
export function playNight(w: World, hands: Bot = createBot(), watch: (w: World, events: readonly GameEvent[]) => void = () => {}, limit = 60): void {
  const input = createInput();
  const night = w.director.night!;
  for (let s = 0; s < limit / FIXED_DT && !isOver(night); s++) {
    hands(w, input);
    stepWorld(w, input, FIXED_DT);
    watch(w, w.events.items.slice(0, w.events.count));
    w.events.clear();
  }
}

/** What a night was like. */
export interface NightRecord {
  /** Seconds at the first, second and third stroke. */
  strokes: number[];
  kills: number;
  /** Share of his life at the first stroke, and the least before it. */
  life: number;
  least: number;
  /** Bodies alive, in the mean and at the most, before the first stroke. */
  alive: number;
  most: number;
  /** Seconds without anybody alive, after the first has come. */
  empty: number;
  skills: number[];
  /** Metres from where he began, at the first stroke. */
  away: number;
}
export function recordNight(w: World, hands?: Bot): NightRecord {
  const { x, z } = w.hero;
  const r: NightRecord = { strokes: [], kills: 0, life: 1, least: 1, alive: 0, most: 0, empty: 0, skills: [], away: 0 };
  const used = new Set<number>();
  playNight(w, hands, (_, events) => {
    for (const e of events) {
      if (e.type === Ev.Toll && e.a > 0) r.strokes.push(w.time);
      else if (e.type === Ev.SkillCast) used.add(e.a);
      else if (e.type === Ev.Evade) used.add(6);
    }
    if (r.strokes.length > 0) return;
    r.life = w.hero.hp / w.stats.maxHp;
    r.least = Math.min(r.least, r.life);
    r.most = Math.max(r.most, w.enemies.alive);
    r.alive += w.enemies.alive * FIXED_DT;
    if (w.enemies.alive === 0 && w.time > 1) r.empty += FIXED_DT;
    r.kills = w.run.kills;
    r.away = Math.hypot(w.hero.x - x, w.hero.z - z);
  });
  r.alive /= r.strokes[0] ?? w.time;
  r.skills = [...used].sort();
  return r;
}
