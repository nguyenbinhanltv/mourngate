import { DamageType, EnemyType, Life, Rarity, Slot, Tier, type RarityT } from './core/ids';
import type { Game } from './game';
import { rollAffixes } from './sim/affixes';
import { damageEnemy } from './sim/combat';
import { findSpot } from './sim/director';
import { spawnEnemy } from './sim/enemies';
import { placeHero } from './sim/hero';
import { dropItem } from './sim/loot';
import { nearestOpen, type Vec2 } from './sim/nav';
import { ENEMIES, WAX } from './sim/tuning';
import { clearWax, pour, waxHears } from './sim/wax';
import type { World } from './sim/world';
import { generateItem } from './systems/item-gen';
import { xpForLevel } from './systems/stats-compute';
import { monsterLevel } from './systems/tiers';
import type { DebugCommands, StressReport } from './ui/debug';
import { PRESETS } from './vfx/presets';

const at: Vec2 = { x: 0, z: 0 };
const frames = async (n: number): Promise<void> => {
  for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
};

function spawnNear(w: World, type: number, tier: number, affix: number, from: number, to: number): number {
  const { x, z } = w.hero;
  if (!findSpot(w, x, z, from, to, ENEMIES[type]!.radius, at)) return -1;
  return spawnEnemy(w, type, at.x, at.z, tier, affix, -1, false);
}

/** The actions behind the debug overlay. Browser checks use the same ones. */
export function createDebugCommands(game: Game, toggleBot: () => boolean): DebugCommands {
  const world = (): World => game.world!;
  const cmd: DebugCommands = {
    spawnPack() {
      const w = world();
      for (let i = 0; i < 8; i++) spawnNear(w, EnemyType.Husk, Tier.Normal, 0, 4, 8);
      for (let i = 0; i < 2; i++) spawnNear(w, EnemyType.Votary, Tier.Normal, 0, 6, 9);
    },
    spawnElite() {
      const w = world();
      spawnNear(w, w.rng.chance(0.5) ? EnemyType.Oathbound : EnemyType.Hauler, Tier.Elite, rollAffixes(w.rng, Tier.Elite, 2), 5, 8);
    },
    spawnWax() {
      const w = world();
      // The command works in every place. Only those with wax works have it by themselves.
      w.wax.on = true;
      for (let i = 0; i < 6; i++) spawnNear(w, EnemyType.Taperling, Tier.Normal, 0, 3, 6);
      spawnNear(w, EnemyType.Clot, Tier.Normal, 0, 6, 9);
    },
    pourWax() {
      const w = world();
      w.wax.on = true;
      pour(w, w.hero.x, w.hero.z, WAX.slump.r, WAX.slump.seconds);
    },
    touchWax(frost) {
      const { x, z } = world().hero;
      waxHears(world(), x, z, 0, 6, Math.PI, frost ? DamageType.Frost : DamageType.Fire, false);
    },
    toggleWax() {
      const { wax } = world();
      if (wax.on) clearWax(world());
      return (wax.on = !wax.on);
    },
    async spawnBoss(type = EnemyType.Boss) {
      const { boss, enemies, level } = world();
      const other = boss >= 0 && enemies.type[boss] !== type;
      // Behind the title the world stands still.
      if (!level.boss || other || game.panel === 'title') await game.startRun({ kind: 'bossrush', tier: game.run!.tier });
      const w = world();
      const arena = w.level.boss!;
      arena.type = type;
      placeHero(w, arena.x, arena.z + arena.arenaRadius * 0.45, Math.PI);
    },
    killAll() {
      const w = world();
      const e = w.enemies;
      for (let i = 0; i < e.cap; i++) if (e.life[i] === Life.Alive) damageEnemy(w, i, 1e12, 0, 0, 0, 1, 0);
    },
    levelUp() {
      const p = game.profile;
      world().run.xp += xpForLevel(p.level) - p.xp;
    },
    dropLegendary() {
      const w = world();
      const p = game.profile;
      const level = monsterLevel(p.level, w.tier.index);
      // Out of reach, in front of the camera, so that beams and labels can be looked at.
      if (!nearestOpen(w.nav, w.hero.x - 2.8, w.hero.z - 2, 0.4, at)) return;
      ([Rarity.Legendary, Rarity.Rare, Rarity.Magic, Rarity.Common] as RarityT[]).forEach((r, i) => dropItem(w, at.x, at.z, generateItem(w.rng, level, r, undefined, 0, p.classId), i));
    },
    healFull() {
      const w = world();
      w.hero.hp = w.stats.maxHp;
      w.hero.resource = w.stats.maxResource;
      w.hero.cooldown.fill(0);
      w.hero.charges[Slot.Potion] = w.hero.chargesMax[Slot.Potion]!;
    },
    setSpeed: (s) => void (game.speed = s),
    setFreeCamera: (on) => game.views.stage.cam.setFree(on),
    toggleBot,
    effects: PRESETS.map((p) => p.id).sort(),
    playEffect(id) {
      const { x, z, yaw } = world().hero;
      const d = 2.6;
      game.views.vfx.play(id, { x: x + Math.sin(yaw) * d, z: z + Math.cos(yaw) * d, yaw, radius: 2.4 });
    },
    nextZone() {
      const w = world();
      const l = w.level;
      const zone = (w.zone + 1) % l.zones.length;
      // The middle of the zone's floor, from there the nearest place to stand.
      let n = 0;
      let x = 0;
      let z = 0;
      for (let i = 0; i < l.cells.length; i++) {
        if (l.cells[i] !== 1 || l.zone[i] !== zone) continue;
        x += i % l.w;
        z += Math.floor(i / l.w);
        n++;
      }
      if (n && nearestOpen(w.nav, l.originX + (x / n + 0.5) * 0.5, l.originZ + (z / n + 0.5) * 0.5, w.hero.radius, at, 40)) placeHero(w, at.x, at.z, w.hero.yaw);
    },
    /** 10 rounds of a new level, 50 kills and 30 effects each; memory is compared after the first and the last round. */
    async stress(cycles = 10): Promise<StressReport> {
      const read = (): { geometries: number; textures: number } => {
        const i = game.views.stage.info();
        return { geometries: i.geometries, textures: i.textures };
      };
      const round = async (n: number): Promise<void> => {
        await game.startRun({ kind: n % 2 ? 'dungeon' : 'waves', tier: 0, seed: 100 + (n % 4) });
        const w = world();
        w.debug.god = true;
        for (let k = 0; k < 50; k++) spawnNear(w, k % 4, k % 17 === 0 ? Tier.Elite : Tier.Normal, 0, 2, 12);
        for (let k = 0; k < 30; k++) game.views.vfx.play(PRESETS[k % PRESETS.length]!.id, { x: w.hero.x, z: w.hero.z, radius: 2 });
        await frames(20);
        cmd.killAll();
        await frames(40);
      };
      // Two warm-up rounds: pools and shaders that are created once are not a leak.
      for (let n = 0; n < 4; n++) await round(n);
      const before = read();
      for (let n = 0; n < cycles; n++) await round(n);
      // Compare the same level as in the last warm-up round.
      await round(3);
      const after = read();
      return { cycles, before, after, deltaGeometries: after.geometries - before.geometries, deltaTextures: after.textures - before.textures };
    },
  };
  return cmd;
}
