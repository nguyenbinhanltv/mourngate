import { TIERS } from '@/game/systems/tiers';
import type { GameApi } from '@/game/api';
import { FIXED_DT } from '@/game/core/constants';
import { Ev, HitFlag } from '@/game/core/events';
import { Affix, BuffId, EnemyState, EnemyType, Life, LootKind, Rarity, Slot, Tier } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { createWorld } from '@/game/sim/create';
import { createDirector } from '@/game/sim/director';
import { spawnEnemy } from '@/game/sim/enemies';
import { resetHero } from '@/game/sim/hero';
import { dropItem } from '@/game/sim/loot';
import { stepWorld } from '@/game/sim/step';
import { createInput, type World } from '@/game/sim/world';
import { generateItem } from '@/game/systems/item-gen';
import { EquipSlot, type EquipSlotT } from '@/game/systems/items';
import { buildArena } from '@/game/systems/levels/arena';
import { buildMourngate } from '@/game/systems/levels/mourngate';
import { createProfile } from '@/game/systems/profile';
import { createStats } from '@/game/systems/stats';
import { computeStats } from '@/game/systems/stats-compute';
import { paintGlobeRing, paintHound, paintRinger } from '@/game/ui/globes';
import { createHud, type Hud } from '@/game/ui/hud';
import { getIcon, ICON_IDS } from '@/game/ui/icons';
import { Toast } from '@/game/ui/toasts';
import { bench } from './harness';

/**
 * HUD bench. ?s=combat|boss|shield|stagger|low|loot|map|waves|empty picks a frozen scene, ?sim=1 runs the real fight,
 * ?c=1 the second class, ?tier=0..5, ?msg=<toast id>|zone|level|boss|title shows a message 0.3 s after the start.
 * ?sheet=icons|art&px=54 shows the painted art alone.
 */
const q = new URLSearchParams(location.search);
const g = window as unknown as Record<string, unknown>;

function sheet(kind: string): void {
  document.body.style.cssText = 'margin:10px;background:#161c1e;color:#999;font:10px monospace';
  const px = Number(q.get('px') ?? 110);
  if (kind === 'icons') {
    for (const id of ICON_IDS) document.body.insertAdjacentHTML('beforeend', `<div style="display:inline-block;margin:3px;text-align:center"><img src="${getIcon(id)}" width=${px} height=${px} alt=""><br>${id}</div>`);
  } else for (const c of [paintRinger(px), paintHound(px), paintGlobeRing(px / 2)]) document.body.append(c);
  g.__ready = true;
}

function fakeApi(w: () => World, p: ReturnType<typeof createProfile>): GameApi {
  const nothing = (): void => undefined;
  const calls: string[] = [];
  g.__calls = calls;
  const known: Partial<GameApi> = {
    version: 0, profile: p, panel: null, run: null, summary: null, loading: 1, backend: 'webgpu',
    get world() { return w(); },
    get stats() { return w().stats; },
    togglePanel: (id) => void calls.push(id),
    subscribe: () => nothing,
  };
  return known as GameApi;
}

function build(): { w: World; hud: Hud; root: HTMLElement } {
  const s = q.get('s') ?? 'combat';
  const profile = createProfile();
  profile.level = Number(q.get('level') ?? 37);
  profile.classId = Number(q.get('c') ?? 0);
  profile.xp = 4200;
  const stats = createStats();
  computeStats(profile, stats);
  const arena = s === 'boss' || s === 'shield' || s === 'stagger' || s === 'waves' || q.get('sim') === '1';
  const level = arena ? buildArena(s === 'waves' ? 'crypt' : 'boss', { boss: s !== 'waves' }) : buildMourngate();
  const w = createWorld(level, stats, 7);
  if (s === 'waves' || q.get('sim') === '1') w.director = createDirector(level, 'waves');
  w.tier.index = Number(q.get('tier') ?? 3);
  w.hero.classId = profile.classId;
  const [x, z] = (q.get('hero') ?? '0,0').split(',').map(Number) as [number, number];
  resetHero(w);
  Object.assign(w.hero, { x, z, px: x, pz: z, yaw: 2.4 });
  w.zone = arena ? 0 : 1;
  dress(w, s);
  const root = document.body.appendChild(document.createElement('div'));
  root.style.cssText = 'position:fixed;inset:0';
  return { w, root, hud: createHud(root, fakeApi(() => w, profile)) };
}

/** Puts the world into the state that the picture should show. */
function dress(w: World, s: string): void {
  const h = w.hero;
  const e = w.enemies;
  const foe = (type: number, tier: number, x: number, z: number, life: number, affix = 0): number => {
    const i = spawnEnemy(w, type, h.x + x, h.z + z, tier, affix, -1, false);
    e.state[i] = EnemyState.Chase;
    e.hp[i] = e.maxHp[i]! * life;
    return i;
  };
  h.resource = w.stats.maxResource * 0.72;
  if (s === 'empty') return;
  w.director.wave = 4;
  if (s === 'waves') {
    w.director.objective = 3;
    w.director.breather = 74;
    return;
  }
  h.cooldown[Slot.Guard] = 5.4; h.cooldownMax[Slot.Guard] = 11; h.charges[Slot.Guard] = 0;
  h.cooldown[Slot.Ultimate] = 31; h.cooldownMax[Slot.Ultimate] = 45; h.charges[Slot.Ultimate] = 0;
  h.cooldown[Slot.Tactical] = 4; h.cooldownMax[Slot.Tactical] = 9; h.chargesMax[Slot.Tactical] = 2; h.charges[Slot.Tactical] = 1;
  h.cooldown[Slot.Evade] = 1.9; h.cooldownMax[Slot.Evade] = 3.5; h.charges[Slot.Evade] = 1;
  h.charges[Slot.Potion] = 3;
  const buff = (id: number, left: number, max: number): void => { h.buffs[id] = left; h.buffsMax[id] = max; };
  buff(BuffId.Requiem, 9, 12);
  buff(BuffId.Aegis, 3, 5);
  buff(BuffId.Fervour, 8, 10);
  h.killStreak = 14;
  buff(BuffId.Shrine, 22, 30);
  if (s === 'boss' || s === 'shield' || s === 'stagger') {
    const b = (w.boss = foe(EnemyType.Boss, Tier.Boss, 0, -5, s === 'boss' ? 0.71 : 0.44));
    e.stagger[b] = s === 'stagger' ? 1 : 0.55;
    if (s === 'stagger') e.state[b] = EnemyState.Stun;
    if (s === 'shield') e.shield[b] = 500;
    w.director.objective = 2;
    w.director.encounter = 2;
    return;
  }
  if (s === 'low') {
    h.hp = w.stats.maxHp * 0.22;
    buff(BuffId.Poisoned, 4, 6);
    h.resource = 4;
  } else {
    h.hp = w.stats.maxHp * 0.83;
    h.barrier = w.stats.maxHp * (s === 'combat' ? 0.3 : 0);
  }
  if (s === 'loot') {
    const rng = new Rng(5);
    for (let i = 0; i < 9; i++) {
      const item = generateItem(rng, 40, [0, 1, 2, 3, 2, 1, 4, 3, 0][i] as 0, (i % 5) as EquipSlotT, i + 1, h.classId);
      const k = dropItem(w, h.x - 1.6 + (i % 3) * 1.7, h.z - 2.2 + Math.floor(i / 3) * 1.2, item);
      w.loot.t[k] = 5;
    }
    return;
  }
  w.director.objective = 0;
  w.director.goal[0] = 5;
  w.director.progress[0] = 2;
  foe(EnemyType.Oathbound, Tier.Elite, 3.6, -2.6, 0.62, Affix.Frozen | Affix.Shielded | Affix.Hasted);
  foe(EnemyType.Hauler, Tier.Champion, -4.4, -2.2, 0.8);
  for (let i = 0; i < 7; i++) foe(i % 3 ? EnemyType.Husk : EnemyType.Votary, Tier.Normal, Math.cos(i * 0.9) * 3.4, Math.sin(i * 0.9) * 2.8 + 0.6, i % 4 ? 0.2 + i * 0.1 : 1);
}

async function main(): Promise<void> {
  const b = await bench();
  let { w, hud, root } = build();
  b.hero.x = w.hero.x;
  b.hero.z = w.hero.z;
  b.stage.cam.snap(w.hero.x, w.hero.z);
  const msg = q.get('msg');
  const say = (): void => {
    const ev = w.events;
    if (msg === 'zone') {
      ev.push(Ev.ZoneEnter, 0);
      ev.push(Ev.ZoneEnter, 1);
    } else if (msg === 'title') ev.push(Ev.ZoneEnter, 0);
    else if (msg === 'level') ev.push(Ev.LevelUp, 38);
    else if (msg === 'line') ev.push(Ev.BossPhase, 0, 1);
    else if (msg !== null) ev.push(Ev.Toast, Number(msg) as (typeof Toast)[keyof typeof Toast], 4, 0, 0, 0, 0, 4798, 1240);
  };
  const input = createInput();
  const costs: number[] = [];
  let acc = 0;
  let clock = 0;
  let next = 0;
  let said = false;
  const fight = q.get('sim') === '1';
  const hits = q.get('hits') === '1' || fight;
  const autopilot = (): void => {
    const h = w.hero;
    h.hp = Math.max(h.hp, w.stats.maxHp * 0.4);
    let best = -1;
    let near = 1e9;
    for (let i = 0; i < w.enemies.cap; i++) {
      if (w.enemies.life[i] !== Life.Alive) continue;
      const d = (w.enemies.x[i]! - h.x) ** 2 + (w.enemies.z[i]! - h.z) ** 2;
      if (d < near) { near = d; best = i; }
    }
    if (best < 0) { input.held = 0; return; }
    input.aimX = w.enemies.x[best]!;
    input.aimZ = w.enemies.z[best]!;
    input.held = 1 << (w.tick % 200 < 120 ? Slot.Basic : Slot.Core);
    input.pressed = w.tick % 90 === 0 ? 1 << [Slot.Tactical, Slot.Guard, Slot.Ultimate, Slot.Swap][Math.floor(w.tick / 90) % 4]! : 0;
  };
  b.onFrame((dt) => {
    clock += dt;
    if (fight) {
      acc = Math.min(acc + dt, 0.1);
      for (; acc >= FIXED_DT; acc -= FIXED_DT) { autopilot(); stepWorld(w, input, FIXED_DT); }
      b.hero.x = w.hero.x;
      b.hero.z = w.hero.z;
    }
    if (hits && !fight && clock > next) {
      next = clock + 0.12;
      const e = w.enemies;
      const i = Math.floor(Math.random() * e.used);
      const r = Math.random();
      const big = r > 0.8;
      w.events.push(Ev.EnemyHit, i, 0, e.x[i]!, e.z[i]!, 0, 0, (big ? 130_000 : 9277) * (0.6 + Math.random()), 0, r > 0.93 ? HitFlag.Overpower : r > 0.6 ? HitFlag.Crit : 0);
    }
    if (!said && clock > 0.3) { said = true; say(); }
    const t0 = performance.now();
    hud.onEvents(w);
    hud.sync(w, b.stage.cam, dt);
    costs.push(performance.now() - t0);
    w.events.clear();
  });
  Object.assign(g, {
    __w: w, __hud: hud, __Ev: Ev, __Buff: BuffId, __Loot: LootKind, __Rarity: Rarity, __Equip: EquipSlot, __tiers: TIERS,
    /** Mean, 95th percentile and worst cost of the HUD in ms since the last call, without the first layout. */
    __cost: () => {
      const l = costs.splice(0).slice(2).sort((x, y) => x - y);
      return { frames: l.length, mean: l.reduce((s, v) => s + v, 0) / l.length, p95: l[Math.floor(l.length * 0.95)], max: l.at(-1) };
    },
    /** Disposes the HUD and builds it again; what is left in the page must not grow. */
    __cycle: () => {
      const nodes = document.querySelectorAll('*').length;
      const memory = b.stage.info();
      hud.dispose();
      root.remove();
      ({ w, hud, root } = build());
      Object.assign(g, { __w: w, __hud: hud });
      return { nodes, after: document.querySelectorAll('*').length, geometries: memory.geometries, textures: memory.textures };
    },
  });
}

const kind = q.get('sheet');
if (kind) sheet(kind);
else void main();
