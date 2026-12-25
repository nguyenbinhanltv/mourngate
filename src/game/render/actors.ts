import type { GearSlotId } from '@/contracts/gear';
import { FIXED_DT } from '../core/constants';
import { clamp } from '../core/math';
import type { World } from '../sim/world';
import type { ActorAssets } from './character-loader';
import { Crowd } from './crowd';
import { HeroView } from './hero-view';
import { LootView } from './loot-view';
import type { Actors, Stage } from './types';

export interface ActorsView extends Actors {
  /** When the clothes of the hero are read: `sync` after that shows them. Behind the loading screen. */
  ready(): Promise<void>;
  /** Fetches the clothes he may still find, one file after the other. For the time after the loading screen. */
  prefetch(): void;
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
    ready: () => hero.ready(),
    prefetch: () => hero.prefetch(),
    get shown() {
      return hero.shown;
    },
    setEquipment: (weapon, helm, armor) => hero.setEquipment(weapon, helm, armor),
    setHover: (i) => crowd.setHover(i),
    dispose(): void {
      loot.dispose();
      crowd.dispose();
      hero.dispose();
    },
  };
}
