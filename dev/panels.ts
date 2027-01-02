import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/App';
import type { GameApi, PanelId, RunKind, RunRecord, RunSummary } from '@/game/api';
import { ClassId, Rarity, type RarityT } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { localDay } from '@/game/run-rules';
import * as craft from '@/game/systems/crafting';
import { generateItem } from '@/game/systems/item-gen';
import type { EquipSlotT, Profile } from '@/game/systems/items';
import * as paragon from '@/game/systems/paragon';
import * as prof from '@/game/systems/profile';
import * as tree from '@/game/systems/skill-tree';
import { createStats } from '@/game/systems/stats';
import { computeStats } from '@/game/systems/stats-compute';
import { afflictionsOf, dailyReward, dailySeed } from '@/game/systems/daily';
import { readMark } from '@/game/systems/mark';

/**
 * Every panel on a fake GameApi that runs the real systems on sample data.
 * ?panel=<PanelId> &class=0|1 &state=fresh|rich|full &loading=0.4 &summary=win|loss|short|none|first &kind=<RunKind> &daily=1 &scene=1 (real 3D stage behind) &gl=1
 * #mark=today.2.700 = the time of a friend.
 * &click=<css>|<css>.. presses controls one after another, &use=<css> right-clicks, &then=<css>|.. clicks after that, &hover=<css> shows a tooltip; "@n" at the end takes the n-th match.
 * window.__api is the api; window.__log lists UI cues and commands.
 */
const q = new URLSearchParams(location.search);
const rng = new Rng(Number(q.get('seed') ?? 7));
const log: string[] = [];

function sampleProfile(state: string, classId: number): Profile {
  const p = prof.createProfile('Isolde');
  p.classId = classId;
  if (state === 'fresh') return p;
  Object.assign(p, { level: 34, xp: 5200, gold: 48_213, ash: 311, sigils: 4, relics: 0b1001101, tier: 2, tierUnlocked: 3, bestWave: 17, bestBossRush: 412, paragonPoints: 21 });
  const give = (r: RarityT, slot?: EquipSlotT, cls = classId): number => {
    const it = generateItem(rng, 24 + rng.int(0, 10), r, slot, 0, cls);
    prof.addItem(p, it);
    return p.inventory.indexOf(it);
  };
  for (const [slot, r] of [[0, 3], [1, 3], [2, 2], [3, 1], [4, 4]] as [EquipSlotT, RarityT][]) prof.equipItem(p, give(r, slot));
  p.inventory.fill(null);
  p.equipped[classId]![0]!.upgraded = 3;
  p.equipped[classId]![0]!.affixes[1]!.rerolled = true;
  const mix: RarityT[] = [3, 3, 2, 4, 2, 3, 1, 2, 0, 3, 1, 2, 3, 2, 1, 0, 2, 3, 1, 4, 2, 0];
  for (const r of mix) give(r);
  give(Rarity.Legendary, 0, 1 - classId);
  if (state === 'full') while (p.inventory.includes(null)) give(rng.int(0, 3) as RarityT);
  p.inventory.forEach((it, i) => { if (it) { it.isNew = i % 6 === 1; it.locked = i % 7 === 0; } });
  for (let i = 0; i < 23; i++) { const it = generateItem(rng, 20 + i, rng.int(1, 4) as RarityT, undefined, p.nextUid++, classId); p.stash[i] = it; }
  const spend = classId === ClassId.Penitent
    ? ['basic', 'basic', 'thirdHitWave', 'swiftRite', 'scarTissue', 'scarTissue', 'core', 'core', 'core', 'twinWave', 'emberground', 'kindling', 'kindling', 'evade', 'extraCharge', 'barefootMile', 'lightSleeper', 'tactical', 'tactical', 'drag', 'hangmansEye', 'hangmansEye', 'guard', 'thornedWard', 'rivetedFaith', 'guard', 'ultimate']
    : ['basic', 'basic', 'splitShards', 'pierce', 'numbFingers', 'numbFingers', 'core', 'core', 'twinStar', 'hungryStar', 'deepReservoir', 'evade', 'frostStep', 'snowblind', 'tactical', 'brittle', 'crackedMarrow'];
  for (const id of spend) if (!tree.allocateSkill(p, id)) console.warn('sample tree: refused', id);
  // Walk the board greedily towards the middle.
  const goal = paragon.PARAGON_SOCKET;
  for (let n = 0; n < 16; n++) {
    let best = -1;
    let score = Infinity;
    for (let id = 0; id < 225; id++) {
      if (paragon.canAllocateParagon(p, id) !== 'ok') continue;
      const d = Math.abs(Math.floor(id / 15) - Math.floor(goal / 15)) + Math.abs((id % 15) - (goal % 15)) + rng.next() * 1.4;
      if (d < score) { score = d; best = id; }
    }
    paragon.allocateParagon(p, best);
  }
  return p;
}

const DAY = 86_400_000;
const today = localDay(new Date());
/** A made-up past: every kind of run, won and lost, over the last two weeks. */
const past = (n: number): RunRecord[] => Array.from({ length: n }, (_, i): RunRecord => {
  const kind = (['dungeon', 'waves', 'dungeon', 'bossrush', 'campaign'] as const)[i % 5]!;
  return { day: localDay(new Date(Date.now() - Math.floor(i * 0.7) * DAY)), kind, tier: 3 - (i % 4), classId: i % 3 ? 0 : 1, victory: i % 4 !== 3, time: 340 + ((i * 137) % 900), kills: 40 + ((i * 71) % 400), wave: kind === 'waves' ? 6 + (i % 9) : 0, bestHit: 4000 + ((i * 7919) % 240_000), daily: kind === 'dungeon' && i % 2 === 0 };
});

/** A made-up run: `win` with a record, `short` of the best, `loss`, `first` win of all, `none` = nothing was struck. */
function sampleRun(how: string, kind: RunKind, classId: number): RunSummary {
  const hits: readonly (readonly [string, string, number])[] = classId === ClassId.Penitent
    ? [['cindercleave', 'Cinder Cleave', 4_861_200], ['requiem', 'Requiem', 2_204_110], ['penance', 'Penance', 1_190_400], ['bleed', 'Bleeding', 702_300], ['graveEcho', 'Grave Echo', 418_900], ['detonate', 'Detonation', 230_550], ['gallowschains', 'Gallows Chains', 96_020], ['burn', 'Burning', 41_870]]
    : [['hollowstar', 'Hollow Star', 3_120_000], ['rimeshards', 'Rime Shards', 1_840_000], ['starlesswinter', 'Starless Winter', 990_000], ['shatter', 'Shattering', 610_000], ['wintersgrasp', "Winter's Grasp", 208_000]];
  const won = how !== 'loss' && how !== 'none';
  const damage = how === 'none' ? [] : hits.map(([source, name, amount]) => ({ source, name, amount }));
  return {
    kind, victory: won, time: how === 'none' ? 9 : 754, kills: how === 'none' ? 0 : 312, gold: 8421, items: 19, wave: kind === 'waves' ? 14 : 0, unlockedTier: how === 'win' ? 4 : -1, tier: 2, classId,
    before: how === 'first' || how === 'none' ? { time: 0, wave: 0 } : { time: how === 'win' ? 795 : 702, wave: how === 'win' ? 11 : 17 },
    record: how === 'win' || how === 'first', daily: q.get('daily') === '1' ? today : null, waits: kind === 'waves' ? 14 : kind === 'bossrush' && !won ? 2 : 0,
    detail: {
      damage, dealt: damage.reduce((sum, d) => sum + d.amount, 0) * 1.04, bestHit: damage[0] ? { source: damage[1]!.source, name: damage[1]!.name, amount: 128_402 } : { source: '', name: '', amount: 0 },
      taken: 48_210, eliteKills: 9, potions: 4, deaths: won ? 0 : 1, killer: won ? null : { name: 'Merewen the Unshriven', attack: 'Falling bell' },
      contract: kind === 'dungeon' ? { name: 'Three on One Rope', kept: won } : null,
      candles: kind === 'waves' ? 6 : 0,
      lights: kind === 'dungeon' && won ? { home: 4, set: 0 } : null,
    },
  };
}

const profile = sampleProfile(q.get('state') ?? 'rich', Number(q.get('class') ?? 0));
if ((q.get('state') ?? 'rich') !== 'fresh') profile.history = past(20);
const stats = createStats();
const subs = new Set<() => void>();
const bump = (): void => { computeStats(profile, stats); api.version++; subs.forEach((f) => f()); };
const did = (name: string, ok: boolean): boolean => { log.push(`${name}:${ok}`); if (ok) bump(); return ok; };
const summary = q.get('summary');
const api = {
  version: 1, profile, stats, world: null,
  panel: (q.get('panel') ?? 'character') as PanelId | null,
  run: { kind: 'dungeon', tier: 2, seed: 4 },
  summary: summary ? sampleRun(summary, (q.get('kind') ?? 'dungeon') as RunKind, profile.classId) : null,
  mark: readMark(location.hash.replace('today', today)), loading: Number(q.get('loading') ?? 1), backend: 'webgpu', fps: 59.7,
  subscribe(cb: () => void) { subs.add(cb); return () => void subs.delete(cb); },
  openPanel(id: PanelId | null) { this.panel = id; log.push(`open:${id}`); bump(); },
  togglePanel(id: PanelId) { this.openPanel(this.panel === id ? null : id); },
  equip: (i) => did('equip', prof.equipItem(profile, i)), unequip: (s) => did('unequip', prof.unequipItem(profile, s)),
  drop: (i) => did('drop', prof.takeItem(profile, i) !== null), sort() { prof.sortItems(profile.inventory); did('sort', true); },
  toggleLock: (r) => void did('lock', prof.toggleLock(profile, r)), toStash: (i) => did('toStash', prof.moveToStash(profile, i)), fromStash: (i) => did('fromStash', prof.moveFromStash(profile, i)),
  salvage: (i) => did('salvage', craft.salvageItem(profile, i)), salvageAll(r) { const n = craft.salvageAll(profile, r); did('salvageAll', n > 0); return n; },
  rerollCost: craft.rerollCost, reroll: (r, i) => did('reroll', craft.rerollAffix(profile, r, i, rng)), upgradeCost: craft.upgradeCost, upgrade: (r) => did('upgrade', craft.upgradeItem(profile, r)),
  enshrineCost: craft.enshrineCost, enshrine: (r, i) => did('enshrine', craft.enshrine(profile, r, i)),
  setLootFilter(r) { prof.setLootFilter(profile, r); did('filter', true); },
  allocateSkill: (id) => did('allocate', tree.allocateSkill(profile, id)), refundSkill: (id) => did('refund', tree.refundSkill(profile, id)), resetSkills() { tree.resetSkills(profile); did('resetSkills', true); },
  allocateParagon: (c) => did('paragon', paragon.allocateParagon(profile, c)), resetParagon() { paragon.resetParagon(profile); did('resetParagon', true); },
  selectClass: (c) => void did('class', prof.selectClass(profile, c)),
  async startRun(o) { log.push(`start:${JSON.stringify(o)}`); this.panel = null; bump(); },
  respawn() { log.push('respawn'); this.panel = null; bump(); }, leaveRun() { log.push('leave'); this.panel = 'title'; this.summary = null; bump(); },
  setSettings(patch) { Object.assign(profile.settings, patch); did('settings', true); }, resetSave() { did('resetSave', true); }, loadSave(p) { did(`loadSave ${p.level}`, true); },
  playUi: (cue) => void log.push(cue),
  daily(tier) { const seed = dailySeed(today, tier); return { day: today, seed, afflictions: afflictionsOf(seed, tier), best: tier < 2 ? 611 : 0, reward: tier < 2 ? null : dailyReward(tier) }; },
} as { -readonly [K in keyof GameApi]: GameApi[K] };
computeStats(profile, stats);

if (q.get('scene') === '1') await (await import('./harness')).bench();
else document.body.style.cssText = 'margin:0;height:100vh;background:radial-gradient(60% 60% at 38% 42%,#3a4a4a,#141d1f 60%,#07090a);overflow:hidden';
const root = document.getElementById('ui')!;
root.style.cssText = 'position:fixed;inset:0;pointer-events:none';
createRoot(root).render(createElement(App, { api }));
Object.assign(window, { __api: api, __log: log });
const frame = (): Promise<unknown> => new Promise((r) => setTimeout(r, 60));
const pick = (sel: string): Element | undefined => { const [css, n] = sel.split('@'); return document.querySelectorAll(css!)[Number(n ?? 0)]; };
await frame();
for (const sel of q.get('click')?.split('|') ?? []) { (pick(sel) as HTMLElement | undefined)?.click(); await frame(); }
const use = q.get('use');
if (use) pick(use)?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
await frame();
const then = q.get('then');
for (const sel of then?.split('|') ?? []) { (pick(sel) as HTMLElement | undefined)?.click(); await frame(); }
const over = q.get('hover');
if (over) pick(over)?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
await frame();
(window as unknown as Record<string, unknown>).__ready = true;
