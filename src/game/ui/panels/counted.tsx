import type { ReactNode } from 'react';
import { LICENCES, OWN_SERVER } from '../../core/portal';
import { asksNotToBeCounted } from '../../count';
import { useGame } from '../use-game';
import { Toggle } from './ui';

const LABEL = 'Count this visit';

/** What is counted, in one line, and the way to say no. Who has said no to his browser already needs no second time. */
export function Counted(): ReactNode {
  const game = useGame();
  if (!OWN_SERVER) return null;
  if (asksNotToBeCounted(navigator)) return <div className="row toggle off"><span>{LABEL}<small>Your browser asks not to be counted, so nothing is.</small></span><i aria-hidden="true" /></div>;
  return <Toggle label={LABEL} hint="Only sums: how far, how long, what device and what language." value={game.profile.settings.count} onChange={(count) => game.setSettings({ count })} />;
}

/** The texts that belong to the page and not to the game. */
export const Papers = (): ReactNode => (
  <><a href={LICENCES} target="_blank" rel="noopener" title="Opens in a new tab">Licences</a>{OWN_SERVER && <> · <a href="/privacy.md" target="_blank" rel="noopener" title="Opens in a new tab">Privacy</a></>}</>
);
