// Actor bench on a hand-made World: scripted enemies, hero and drops, no sim rules. scene=sim runs the real sim instead.
// ?scene=parade|states|corpses|hero|gear|loot|fight|sim &mood= &gl=1 &q= &dt=0.016 &close=1 (camera near) &at=x,z (camera target) &follow=1 &stop=1.2 (freeze; window.__runTo(t) goes on)
// parade: &type=0..5 (one type, all clips) &anim= &t=0..1 (hold a pose). hero: &class= &slot= &weapon= &helm= &armor= &hold=0..1 &barrier=1
// gear: &class= &weapon= &helm= &armor= &yaw=0.3 (radians); without a base it goes through all of them, two outfits in a second, or &gear=3 for one of these.
// wall=1: a wall between hero and camera, for his outline behind it. framing=normal|elite|boss.
// fight: &enemies=40. window.__measure(): GPU and CPU cost of the actors. window.__memory(): counts after dispose and re-create.
import { BoxGeometry, GPUTimer, Mesh, MeshStandardNodeMaterial, PlaneGeometry, type Object3D } from 'three/webgpu';
import { float, floor, fract, hash, max, positionWorld, smoothstep, texture, vec2 } from 'three/tsl';
import { CAP, FIXED_DT, TAU } from '@/game/core/constants';
import { Ev, EventQueue } from '@/game/core/events';
import { Affix, Anim, ANIM_COUNT, EnemyState, HeroState, Life, LootKind, Rarity, Slot, Status, Tier } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { createActors, type ActorsView } from '@/game/render/actors';
import { CAMERA } from '@/game/render/camera';
import { loadActorAssets } from '@/game/render/character-loader';
import { NOISE } from '@/game/render/uniforms';
import { AI, COMBAT, ENEMIES, HERO, LOOT, SKILLS } from '@/game/sim/tuning';
import { spawnEnemy } from '@/game/sim/enemies';
import { stepWorld } from '@/game/sim/step';
import { createFallen } from '@/game/sim/fallen';
import { createEnemyPool, createHeroSim, createLootPool, createInput, type World } from '@/game/sim/world';
import { BASES } from '@/game/systems/item-gen';
import type { Item } from '@/game/systems/items';
import { arena } from '../tests/sim-arena';
import { bench } from './harness';

const url = new URLSearchParams(location.search);
if (!url.has('bare')) history.replaceState(null, '', `${location.pathname}${location.search}${location.search ? '&' : '?'}bare=1`);
const { stage, query, hero: camAt, onFrame } = await bench();
const num = (k: string, d: number): number => Number(query.get(k) ?? d);
const scene = query.get('scene') ?? 'parade';
const rng = new Rng(num('seed', 5));

/* ------------------------------------------------------------------------------------------------------------ stage */

const snow = query.get('mood') === 'snow';
const floorMat = new MeshStandardNodeMaterial();
{
  const p = positionWorld.xz;
  const q = vec2(p.x.add(p.y), p.x.sub(p.y)).mul(0.7071 / 0.8);
  const e = fract(q).sub(0.5).abs();
  const joint = smoothstep(float(0.465), float(0.49), max(e.x, e.y));
  const cell = floor(q);
  const tone = hash(cell.x.mul(17.3).add(cell.y.mul(131.7))).mul(0.35).add(0.8);
  const stain = texture(NOISE, p.mul(0.08)).r.add(0.5);
  floorMat.colorNode = (snow ? float(0.46) : float(0.135)).mul(tone).mul(stain).mul(joint.mul(snow ? 0.2 : 0.75).oneMinus());
  floorMat.roughnessNode = float(0.8);
}
const ground = new Mesh(new PlaneGeometry(120, 120).rotateX(-Math.PI / 2), floorMat);
ground.receiveShadow = true;
stage.layers.ground.add(ground);
stage.lights.setStatic([{ kind: 'brazier', x: -5.5, y: 1.4, z: -3.5 }, { kind: 'torch', x: 6, y: 2.2, z: -4 }, { kind: 'brazier', x: 5, y: 1.4, z: 4.5 }]);

if (query.get('wall') === '1') {
  const wall = new Mesh(new BoxGeometry(5, 2.6, 0.3).translate(0, 1.3, 1.7), new MeshStandardNodeMaterial({ color: 0x3c3d36, roughness: 0.85 }));
  wall.castShadow = wall.receiveShadow = true;
  stage.layers.props.add(wall);
}
stage.cam.setFraming(CAMERA.framing[query.get('framing') as keyof typeof CAMERA.framing] ?? CAMERA.framing.normal);

/* ------------------------------------------------------------------------------------------------------------ world */

/** The hero hacks through waves on his own. */
const real = scene === 'sim' ? arena({ ai: true, classId: num('class', 0), stats: { damageMin: num('damage', 14), damageMax: 26, critChance: 0.2, maxHp: 1e5, hpRegen: 1e4, resourceRegen: 40 } }) : null;
/** Only the fields that the actor views read. */
const w = real ?? {
  events: new EventQueue(), time: 0, tick: 0, hitstop: 0, timeScale: 1,
  hero: createHeroSim(), fallen: createFallen(), stats: { maxHp: 100 }, enemies: createEnemyPool(), loot: createLootPool(), lootItems: new Map<number, Item>(),
} as unknown as World;
const { enemies: e, hero: h, loot: l } = w;
let used = 0;

interface Script { step(i: number, dt: number): void }
const scripts: (Script | null)[] = Array.from({ length: CAP.enemies }, () => null);
function enemy(type: number, x: number, z: number, yaw: number, script: Script | null = null, tier: number = Tier.Normal, affix = 0): number {
  const i = used++;
  e.life[i] = Life.Alive;
  e.type[i] = type;
  e.tier[i] = tier;
  e.affix[i] = affix;
  e.x[i] = e.px[i] = x;
  e.z[i] = e.pz[i] = z;
  e.yaw[i] = e.pyaw[i] = yaw;
  e.scale[i] = tier === Tier.Elite ? 1.18 : tier === Tier.Champion ? 1.07 : 0.96 + rng.next() * 0.08;
  e.radius[i] = ENEMIES[type]!.radius;
  e.seed[i] = rng.next();
  e.hp[i] = e.maxHp[i] = 10;
  scripts[i] = script;
  return i;
}

/** Loops one clip the way the sim would drive it. */
const play = (anim: number, speed = 0, hold = -1): Script => ({
  step(i, dt) {
    const { strike, total } = attackOf(e.type[i]!, anim);
    if (e.anim[i] !== anim) e.animT[i] = 0;
    e.anim[i] = anim;
    if (hold >= 0) e.animT[i] = hold;
    else if (anim === Anim.Idle || anim === Anim.Stun) e.animT[i] = e.animT[i]! + dt;
    else e.animT[i] = (e.animT[i]! + dt / total) % 1.25;
    if (hold < 0 && e.animT[i]! > 1 && total > 0 && anim > Anim.Run) e.animT[i] = Math.min(e.animT[i]!, 1.24);
    const winding = strike > 0 && e.animT[i]! < strike;
    e.state[i] = winding ? EnemyState.Windup : EnemyState.Idle;
    e.stateT[i] = e.animT[i]!;
    e.stateDur[i] = strike || 1;
    e.x[i] = e.x[i]! + Math.sin(e.yaw[i]!) * speed * dt;
    e.z[i] = e.z[i]! + Math.cos(e.yaw[i]!) * speed * dt;
    if (speed > 0 && Math.hypot(e.x[i]! - camAt.x, e.z[i]! - camAt.z) > 7) {
      e.yaw[i] = Math.atan2(camAt.x - e.x[i]!, camAt.z - e.z[i]!) + 0.4;
      e.pyaw[i] = e.yaw[i]!;
    }
  },
});
function attackOf(type: number, anim: number): { strike: number; total: number } {
  const a = ENEMIES[type]!.attacks.find((k) => k.anim === anim);
  if (!a) return { strike: 0, total: anim === Anim.Hit ? 0.3 : anim === Anim.Evade ? 0.4 : 0.9 };
  const total = a.windup + a.active + a.recover;
  return { strike: a.windup / total, total };
}
function kill(i: number, second = false): void {

  e.life[i] = Life.Dying;
  e.state[i] = EnemyState.Dying;
  e.anim[i] = second ? Anim.Death2 : Anim.Death;
  e.animT[i] = e.deathT[i] = 0;
  e.flash[i] = 1;
  e.status[i] = 0;
  scripts[i] = null;
}

let uid = 1;
let drops = 0;
function drop(kind: number, rarity: number, x: number, z: number, fx: number, fz: number, delay: number, base = 'greatsword', amount = 20): void {
  const i = drops++;
  const def = BASES.find((b) => b.id === base)!;
  l.active[i] = 1;
  l.used++;
  l.kind[i] = kind;
  l.rarity[i] = rarity;
  l.x[i] = x; l.z[i] = z; l.fromX[i] = fx; l.fromZ[i] = fz;
  l.t[i] = -delay;
  l.arc[i] = LOOT.arc;
  l.amount[i] = amount;
  if (kind === LootKind.Item) {
    l.item[i] = uid;
    w.lootItems.set(uid++, { slot: def.slot, rarity, base } as Item);
  }
}

/* ------------------------------------------------------------------------------------------------------------ scenes */

type Tick = (dt: number) => void;
let tick: Tick = () => {};
let gear: [string | null, string | null, string | null] = [query.get('weapon'), query.get('helm'), query.get('armor')];

const scenes: Record<string, () => void> = {
  parade() {
    const type = query.has('type') ? num('type', 0) : -1;
    const hold = num('t', -1);
    if (type < 0) {
      const spots = [[-4.4, 1.6], [-2.2, 2.4], [2.4, 1.6], [4.9, 2.4]] as const;
      spots.forEach(([x, z], t) => enemy(t, x, z, t < 2 ? 0.3 : -0.3, play(num('anim', 0), 0, hold)));
      enemy(3, 6.6, -0.6, -0.5, play(num('anim', 0), 0, hold), Tier.Elite, Affix.Frozen);
      enemy(4, 0, -4.4, 0, play(num('anim', 0), 0, hold), Tier.Boss);
      return;
    }
    const great = type >= 4;
    const gap = great ? 6.4 : type === 2 ? 2.7 : 2;
    const cols = great ? 4 : 7;
    for (let a = 0; a < ANIM_COUNT; a++) enemy(type, ((a % cols) - (cols - 1) / 2) * gap, Math.floor(a / cols) * gap - gap * 1.1 - 0.4, num('yaw', 0), play(a, 0, hold));
  },
  states() {
    const row = (z: number, type: number, list: ((i: number) => void)[]): void => list.forEach((f, k) => f(enemy(type, (k - (list.length - 1) / 2) * 1.75, z, 0.15, play(Anim.Idle))));
    row(-2.6, num('type', 0), [
      () => {}, (i) => void (e.status[i] = Status.Chill), (i) => void (e.status[i] = Status.Frozen | Status.Chill), (i) => void (e.status[i] = Status.Burn),
      (i) => void (e.affix[i] = Affix.Plagued), (i) => void (e.shield[i] = 5), (i) => void (tick = () => actors.setHover(i)), (i) => void (scripts[i] = { step: (k) => void (e.flash[k] = 1) }),
    ]);
    row(0.2, 3, [Affix.Frozen, Affix.Explosive, Affix.Vampiric, Affix.Hasted, Affix.Plagued, Affix.Stormcaller].map((a, k) => (i: number) => {
      e.tier[i] = k % 3 === 2 ? Tier.Champion : Tier.Elite;
      e.affix[i] = a;
      e.scale[i] = 1.18;
    }));
    for (let t = 0; t < 4; t++) enemy(t, (t - 1.5) * 2.6, 3.1, 0, play(Anim.Attack1, 0, 0.3));
  },
  corpses() {
    for (let k = 0; k < 24; k++) {
      const i = enemy(k % 4, ((k % 8) - 3.5) * 1.5, Math.floor(k / 8) * 2.1 - 2.2, k * 0.8, play(Anim.Idle));
      if (k >= 16) e.status[i] = k % 2 ? Status.Frozen : Status.Burn;
    }
    const age = num('age', 14.35);
    let t = 0;
    tick = (dt) => {
      const before = t;
      t += dt;
      for (let i = 0; i < used; i++) {
        const at = 0.5 + i * 0.02;
        if (before < at && t >= at) kill(i, i % 3 === 0);
        // Rows: settled pose, half dissolved, killed while frozen or burning.
        if (i >= 8 && i < 16 && e.life[i] === Life.Dying && t > 1.6) e.deathT[i] = Math.max(e.deathT[i]!, age + (i - 8) * 0.08);
      }
    };
  },
  hero() {
    h.barrier = num('barrier', 0) * 30;
    const slot = num('slot', -1);
    const hold = num('hold', -1);
    const def = SKILLS[h.classId]![slot];
    let t = 0;
    tick = (dt) => {
      t += dt;
      if (def) {
        const s = def.steps[h.combo % def.steps.length]!;
        const dur = s.windup + s.active + s.recover;
        h.state = HeroState.Attack;
        h.slot = slot;
        h.anim = s.anim;
        h.animT = hold >= 0 ? Math.min(hold, h.animT + dt / dur) : h.animT + dt / dur;
        if (h.animT >= 1) {
          h.animT = 0;
          h.combo = (h.combo + 1) % def.steps.length;
        }
        if (query.get('move') === '1') walk(dt, HERO.moveSpeed * def.moveWhile, 1.2);
      } else if (query.get('evade') === '1') {
        const p = (t % 1.3) / HERO.evadeTime;
        h.state = p < 1 ? HeroState.Evade : HeroState.Idle;
        h.anim = p < 1 ? Anim.Evade : Anim.Idle;
        h.animT = p < 1 ? p : h.animT + dt;
        if (p < 1) h.x += Math.sin(h.yaw) * (HERO.evadeDistance / HERO.evadeTime) * dt;
        if (p < 1) h.z += Math.cos(h.yaw) * (HERO.evadeDistance / HERO.evadeTime) * dt;
        else if (t % 1.3 > 1.2) h.x = h.px = h.z = h.pz = 0;
      } else if (query.get('dead') === '1') {
        h.dead = 1;
        h.anim = Anim.Death;
        h.animT = Math.min(1, h.animT + dt / HERO.fallTime);
      } else {
        h.state = HeroState.Move;
        h.anim = Anim.Run;
        walk(dt, HERO.moveSpeed, 0);
      }
      if (query.get('hit') === '1') h.flash = 1;
    };
  },
  gear() {
    // The real view shows one hero: without a base this scene goes through them, capture it with --times.
    const helms = BASES.filter((b) => b.slot === 1);
    const armors = BASES.filter((b) => b.slot === 2);
    const weapons = BASES.filter((b) => b.slot === 0);
    let t = 0;
    let shown = -1;
    h.yaw = h.pyaw = num('yaw', 0.3);
    tick = (dt) => {
      t += dt;
      h.anim = Anim.Idle;
      h.animT += dt;
      if (gear.some(Boolean)) return;
      const k = num('gear', Math.floor(t / 0.5));
      if (k === shown) return;
      shown = k;
      actors.setEquipment(weapons[k % weapons.length]!.id, helms[k % helms.length]!.id, armors[k % armors.length]!.id);
    };
  },
  loot() {
    const every = num('every', 0);
    const items = [['greatsword', 0], ['sallet', 1], ['cuirass_bell', 2], ['scythe_choir', 3], ['amulet_star', 4], ['ring_bone', 3], ['orb_umbral', 2], ['warhammer', 1]] as const;
    const burst = (): void => {
      l.active.fill(0);
      l.used = drops = 0;
      let k = 0;
      for (const [base, r] of items) {
        const a = (k / items.length) * TAU + 0.35;
        drop(LootKind.Item, r, Math.sin(a) * 3.3, Math.cos(a) * 2.9, 0, -0.4, k++ * 0.09, base);
      }
      drop(LootKind.Gold, 0, 1.3, 1.3, 0, -0.4, k++ * 0.09, undefined, 12);
      drop(LootKind.Gold, 0, -1.2, 1.5, 0, -0.4, k++ * 0.09, undefined, 900);
      drop(LootKind.HealthGlobe, 0, -1.6, -1.4, 0, -0.4, k++ * 0.09);
      drop(LootKind.Potion, 0, 1.6, -1.3, 0, -0.4, k++ * 0.09);
      drop(LootKind.Material, Rarity.Common, 0.4, 2.2, 0, -0.4, k++ * 0.09);
      drop(LootKind.Material, Rarity.Legendary, -0.5, 2.3, 0, -0.4, k++ * 0.09);
    };
    burst();
    h.x = h.px = num('hx', 0);
    h.z = h.pz = num('hz', 0);
    let t = 0;
    tick = (dt) => {
      const before = t;
      t += dt;
      if (every && Math.floor(t / every) !== Math.floor(before / every)) burst();
      const take = num('take', 0);
      if (take && before < take && t >= take) for (let i = 0; i < l.cap; i++) if (l.active[i]) {
        if (l.kind[i] !== LootKind.Item) l.magnet[i] = 1;
        else {
          l.active[i] = 0;
          l.used--;
          w.events.push(Ev.LootPickup, i, l.rarity[i]!, l.x[i]!, l.z[i]!, 0, 0, l.item[i]!, l.kind[i]!);
        }
      }
      for (let i = 0; i < l.cap; i++) {
        if (!l.active[i]) continue;
        l.t[i] = l.t[i]! + dt;
        if (!l.magnet[i]) continue;
        const dx = h.x - l.x[i]!;
        const dz = h.z - l.z[i]!;
        const d = Math.hypot(dx, dz);
        const go = LOOT.magnetSpeed * dt;
        if (d <= LOOT.catchRadius + go) {
          l.active[i] = 0;
          l.used--;
          w.events.push(Ev.LootPickup, i, 0, l.x[i]!, l.z[i]!, 0, 0, 1, l.kind[i]!);
        } else {
          l.x[i] = l.x[i]! + (dx / d) * go;
          l.z[i] = l.z[i]! + (dz / d) * go;
        }
      }
    };
  },
  fight() {
    const n = num('enemies', 40);
    for (let k = 0; k < n; k++) {
      const a = (k / n) * TAU * 3.01;
      const r = 2 + (k / n) * 5.5;
      const type = k % 10 < 5 ? 0 : k % 10 < 8 ? 3 : k % 10 === 8 ? 1 : 2;
      const elite = k === 7 || k === 23;
      const i = enemy(type, Math.sin(a) * r, Math.cos(a) * r, a + Math.PI, null, elite ? Tier.Elite : Tier.Normal, elite ? Affix.Stormcaller : 0);
      scripts[i] = k % 3 === 0 ? play(Anim.Attack1) : k % 3 === 1 ? play(Anim.Run, ENEMIES[type]!.speed) : play(Anim.Walk, ENEMIES[type]!.speed * 0.5);
      if (k % 7 === 0) e.status[i] = Status.Chill;
      if (k % 11 === 0) e.status[i] = Status.Burn;
    }
    for (let k = 0; k < 10; k++) {
      const a = k * 2.4;
      drop(k % 3 === 0 ? LootKind.Item : LootKind.Gold, k % 5, Math.sin(a) * 4, Math.cos(a) * 4, 0, 0, 0.2 + k * 0.09, BASES[k * 3]!.id);
    }
    let t = 0;
    const s = SKILLS[h.classId]![0]!;
    tick = (dt) => {
      t += dt;
      const st = s.steps[h.combo]!;
      h.state = HeroState.Attack;
      h.slot = 0;
      h.anim = st.anim;
      h.animT += dt / (st.windup + st.active + st.recover);
      if (h.animT >= 1) {
        h.animT = 0;
        h.combo = (h.combo + 1) % s.steps.length;
      }
      for (let i = 0; i < used; i += 5) e.flash[i] = Math.max(0, Math.sin(t * 6 + i) * 4 - 3);
      for (let i = 0; i < l.cap; i++) if (l.active[i]) l.t[i] = l.t[i]! + dt;
    };
  },
};
/** Waves of enemies, and a hero who turns to the nearest one, swings and evades. */
const bot = createInput();
function fightOn(sim: World): void {
  const { hero, enemies } = sim;
  if (enemies.alive < num('enemies', 14)) {
    const k = sim.tick;
    const tier = k % 9 === 0 ? Tier.Elite : k % 5 === 0 ? Tier.Champion : Tier.Normal;
    spawnEnemy(sim, k % 10 < 5 ? 0 : k % 10 < 8 ? 3 : k % 10 === 8 ? 1 : 2, hero.x + Math.sin(k * 2.4) * 7, hero.z + Math.cos(k * 2.4) * 6, tier, tier === Tier.Elite ? 1 << (k % 8) : 0, -1, k % 2 === 0);
  }
  let best = Infinity;
  for (let i = 0; i < enemies.cap; i++) {
    if (enemies.life[i] !== Life.Alive) continue;
    const d = Math.hypot(enemies.x[i]! - hero.x, enemies.z[i]! - hero.z);
    if (d >= best) continue;
    best = d;
    bot.aimX = enemies.x[i]!;
    bot.aimZ = enemies.z[i]!;
  }
  const far = best > 2.4 ? 1 / best : 0;
  bot.moveX = (bot.aimX - hero.x) * far;
  bot.moveZ = (bot.aimZ - hero.z) * far;
  const skill = sim.tick % 420 === 200 ? Slot.Evade : sim.tick % 420 === 330 ? Slot.Guard : sim.tick % 420 === 60 ? Slot.Tactical : sim.tick % 150 < 40 ? Slot.Core : Slot.Basic;
  bot.held = far ? 0 : 1 << skill;
  bot.pressed = !far || skill === Slot.Evade ? 1 << skill : 0;
  stepWorld(sim, bot, FIXED_DT);
}
function walk(dt: number, speed: number, offset: number): void {
  const a = w.time * 0.9;
  const dir = a + Math.PI / 2;
  h.vx = Math.sin(dir) * speed;
  h.vz = Math.cos(dir) * speed;
  h.x += h.vx * dt;
  h.z += h.vz * dt;
  h.yaw = dir + offset;
}

/* -------------------------------------------------------------------------------------------------------------- run */

const assets = await loadActorAssets();
let actors: ActorsView = createActors(stage, assets);
if (!real) {
  h.classId = num('class', 0);
  h.yaw = h.pyaw = num('yaw', 0.3);
}
if (scene === 'parade' || scene === 'states' || scene === 'corpses') h.z = h.pz = scene === 'parade' && !query.has('type') ? 0 : 17;
if (!real) (scenes[scene] ?? scenes.parade!)();
if (query.get('close') === '1') for (let k = 0; k < 6; k++) stage.cam.zoomBy(-1);
if (query.has('at')) [camAt.x, camAt.z] = query.get('at')!.split(',').map(Number) as [number, number];

function step(dt: number): void {
  if (real) {
    fightOn(real);
    return;
  }
  w.tick++;
  w.time += dt;
  e.px.set(e.x);
  e.pz.set(e.z);
  e.pyaw.set(e.yaw);
  h.px = h.x;
  h.pz = h.z;
  h.pyaw = h.yaw;
  for (let i = 0; i < used; i++) {
    if (e.life[i] === Life.Dying) {
      e.deathT[i] = e.deathT[i]! + dt;
      e.animT[i] = Math.min(1, e.deathT[i]! / (AI.fallSeconds[e.type[i]!] ?? 0.5));
      e.flash[i] = Math.max(0, e.flash[i]! - COMBAT.flashDecay * dt);
      if (e.deathT[i]! > COMBAT.corpseTime + COMBAT.dissolveTime) e.life[i] = Life.Free;
    } else if (e.life[i] === Life.Alive) scripts[i]?.step(i, dt);
  }
  tick(dt);
}
let left = 0;
let age = 0;
let stop = num('stop', Infinity);
function frame(seconds: number): void {
  const dt = Math.min(seconds, Math.max(0, stop - age));
  age += dt;
  left = Math.min(0.1, left + dt);
  while (left >= FIXED_DT) {
    step(FIXED_DT);
    left -= FIXED_DT;
  }
  actors.sync(w, left / FIXED_DT, dt);
  w.events.clear();
  if (real || query.get('follow') === '1') {
    camAt.x = actors.hero.x;
    camAt.z = actors.hero.z;
  }
}
/** Dresses him behind the curtain, as Views.warm does. */
async function dress(): Promise<void> {
  actors.setEquipment(...gear);
  actors.sync(w, 0, 0);
  await actors.ready();
  actors.sync(w, 0, 0);
}
const g = window as unknown as Record<string, unknown>;
await dress();
await stage.precompile();
actors.prefetch();
onFrame((seconds) => {
  frame(seconds);
  // The clock of the harness already runs while the actors load: captures wait for this one, --ready "window.__age > 1".
  g.__age = age;
});

/* ---------------------------------------------------------------------------------------------------------- measure */

const { renderer } = stage;
const frames = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
};
g.__world = w;
/** Runs on to `t` seconds and freezes there: filmstrips of one take. */
g.__runTo = async (t: number) => {
  stop = t;
  while (age < t - 1e-4) await frames(1);
  await frames(3);
};
g.__standIns = [...assets.enemies, ...assets.heroes].filter((a) => a.standIn).map((a) => a.id);

/** Geometry, texture and program counts must be the same after dispose and re-create. */
g.__memory = async () => {
  const read = (): number[] => {
    const m = renderer.info.memory;
    return [m.geometries, m.textures, m.attributes, m.programs];
  };
  await frames(10);
  const out = [read()];
  for (let k = 0; k < 2; k++) {
    actors.dispose();
    await frames(3);
    out.push(read());
    actors = createActors(stage, assets);
    await dress();
    await frames(10);
    out.push(read());
  }
  return out;
};

/** GPU time of the frame with and without the actor layers, and CPU time of sync alone. */
g.__measure = async (rounds = 5) => {
  renderer.setAnimationLoop(null);
  renderer.frameAutoUpdate = false;
  const timer = new GPUTimer(renderer);
  const { actors: layer } = stage.layers;
  const glow = stage.layers.fx;
  const loot = stage.layers.props;
  /** Actor, effect and loot layers, and shadows of the actors. */
  const variants: Record<string, boolean[]> = {
    all: [true, true, true, true], noActors: [false, true, true, true], noFx: [true, false, true, true], noLoot: [true, true, false, true], noShadows: [true, true, true, false], none: [false, false, false, false],
  };
  const gpu: Record<string, number[]> = {};
  const draws: Record<string, number[]> = {};
  const sync: number[] = [];
  const BATCH = 6;
  // Not everybody throws one: the shell of the hero does it for all he wears.
  const casters: Object3D[] = [];
  layer.traverse((o) => { if (o.castShadow) casters.push(o); });
  for (let r = 0; r < rounds; r++) for (const [name, on] of Object.entries(variants)) {
    [layer.visible, glow.visible, loot.visible] = on as [boolean, boolean, boolean];
    for (const o of casters) o.castShadow = on[3]!;
    for (let pass = 0; pass < 2; pass++) {
      await frames(1);
      timer.begin();
      for (let k = 0; k < BATCH; k++) {
        renderer.updateFrame(0.016);
        const t0 = performance.now();
        frame(0.0167);
        sync.push(performance.now() - t0);
        stage.render(0.016);
      }
      draws[name] = [renderer.info.render.drawCalls, renderer.info.render.triangles];
      let done = false;
      const pending = timer.end().finally(() => { done = true; });
      while (!done) {
        renderer.updateFrame(0);
        await frames(1);
      }
      const t = await pending;
      if (t && pass > 0 && r > 0) (gpu[name] ??= []).push(t.delta / BATCH);
    }
  }
  const mid = (a: number[]): number => a.sort((x, y) => x - y)[a.length >> 1] ?? NaN;
  return { size: [stage.width, stage.height], drawn: actors.drawn, syncMs: mid(sync), gpuMs: Object.fromEntries(Object.entries(gpu).map(([k, v]) => [k, +mid(v).toFixed(2)])), draws };
};
