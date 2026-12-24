import type { ReactNode } from 'react';
import { STASH_SIZE } from '../../systems/items';
import { STATION_NAMES } from '../loot-labels';
import { useGame } from '../use-game';
import { MouseGlyph } from './art';
import { CharacterDock } from './character';
import { ItemGrid, ItemsProvider } from './items';
import { HeadBar } from './ui';

export function StashPanel({ onClose }: { onClose: () => void }): ReactNode {
  const { profile } = useGame();
  const used = profile.stash.filter(Boolean).length;
  return (
    <ItemsProvider mode="stash">
      <section className="mg-panel dock dock-left stash" aria-label={STATION_NAMES.stash}>
        <HeadBar title={STATION_NAMES.stash}><p className={used === STASH_SIZE ? 'down' : undefined}>{used} / {STASH_SIZE}</p></HeadBar>
        <div className="body" data-drop="stash">
          <p className="stash-note">Both of your vows draw from the same chest.</p>
          <ItemGrid where="stash" count={STASH_SIZE} columns={10} label={STATION_NAMES.stash} />
          <p className="card-hints"><span><MouseGlyph button="right" />Move</span><span><MouseGlyph button="drag" />Drag between the grids</span></p>
        </div>
      </section>
      <CharacterDock onClose={onClose} />
    </ItemsProvider>
  );
}
