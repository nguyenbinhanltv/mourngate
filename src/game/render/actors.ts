import type { GearSlotId } from '@/contracts/gear';
import { FIXED_DT } from '../core/constants';
import { ENEMY_ASSET } from '../core/ids';
import { clamp } from '../core/math';
import type { World } from '../sim/world';
import { loadCharacter, loadWeapon, type ActorAssets } from './character-loader';
import { Crowd } from './crowd';
import { HeroView } from './hero-view';
import { LateModels } from './late';
import { LootView } from './loot-view';
import type { Actors, Stage } from './types';

export interface ActorsView extends Actors {
  /**
   * When the clothes of the hero are read, and the models of `foes`, which are enemy types: `sync` after that shows them.
   * Behind the loading screen. Rejects when the file of one of them did not come.
   */
  ready(foes?: readonly number[]): Promise<void>;
  /** Fetches what the start did not wait for, one file after the other: great enemies, the puppet, weapons, which it waits for, and the clothes he may still find. */
  prefetch(): Promise<void>;
  /** True while an enemy of this type has no model yet. Then `ready` has to come before the next frame. */
  lacks(type: number): boolean;
  /** The shapes of helm and chest on the screen, for tests and pages of dev/. */
  readonly shown: Readonly<Record<GearSlotId, string>>;
  /** Enemy under the cursor or -1: gets a pale rim. */
  setHover(enemy: number): void;
  /** Bodies drawn this frame, for budgets and tests. */
  readonly drawn: number;
}

/**
 * Everything that lives: hero, enemies, corpses and drops. Call `sync` once per frame after the sim steps and before
 * `events.clear()`. The assets stay with the caller: dispose the view first, then the assets.
 */
export function createActors(stage: Pick<Stage, 'layers' | 'cam'>, assets: ActorAssets): ActorsView {
  const { actors, fx } = stage.layers;
  const hero = new HeroView(actors, fx, assets);
  const crowd = new Crowd(actors, fx, assets.enemies);
  const loot = new LootView(stage);
  const foes = ENEMY_ASSET.filter((_, i) => assets.enemies[i]?.shell);
  const late = new LateModels([...foes, ...[...assets.weapons.values()].filter((v) => v.shell).map((v) => v.base)], async (name, pause) => {
    const type = foes.indexOf(name as (typeof foes)[number]) < 0 ? -1 : ENEMY_ASSET.indexOf(name as (typeof foes)[number]);
    if (type < 0) await hero.receive(await loadWeapon(name), pause);
    else await crowd.receive(type, await loadCharacter(name), pause);
  });
  let world: World | null = null;
  let shown = 0;
  return {
    hero: hero.at,
    get drawn() {
      return crowd.drawn;
    },
    // Fades, corpses and trails run on sim time: they hold still in a pause and slow down with it.
    sync(w: World, alpha: number): void {
      const now = w.tick + alpha;
      const dt = w === world ? clamp((now - shown) * FIXED_DT, 0, 0.1) : 0;
      world = w;
      shown = now;
      hero.sync(w, alpha, dt);
      crowd.sync(w, alpha, dt);
      loot.sync(w, alpha, dt, hero.at.x, hero.at.z);
    },
    heroSocket: (name, out) => hero.socket(name, out),
    async ready(types = []): Promise<void> {
      await Promise.all([hero.ready(), ...types.map((type) => late.need(ENEMY_ASSET[type]!))]);
    },
    prefetch: () => late.prefetch().then(() => hero.prefetch()),
    lacks: (type) => late.lacks(ENEMY_ASSET[type]!),
    get shown() {
      return hero.shown;
    },
    setEquipment: (weapon, helm, armor) => hero.setEquipment(weapon, helm, armor),
    setHover: (i) => crowd.setHover(i),
    dispose(): void {
      late.dispose();
      loot.dispose();
      crowd.dispose();
      hero.dispose();
    },
  };
}
