import { useCallback, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import type { GameApi, PanelId } from './game/api';
import { askLayout } from './game/core/keys';
import { EquipSlot } from './game/systems/items';
import { GameContext, useGame } from './game/ui/use-game';
import { paintCursor, type CursorKind } from './game/ui/cursor';
import { CharacterPanel } from './game/ui/panels/character';
import { warmItemArt, warmOutfit } from './game/ui/panels/item-art';
import { ParagonBoard } from './game/ui/panels/paragon';
import { DeathScreen, LoadingScreen, PauseMenu, TitleScreen } from './game/ui/panels/screens';
import { HelpPanel, SettingsPanel } from './game/ui/panels/settings';
import { SkillTree } from './game/ui/panels/skills';
import { SmithPanel } from './game/ui/panels/smith';
import { StashPanel } from './game/ui/panels/stash';
import { SummaryScreen } from './game/ui/panels/summary';
import { ARROWS, CUE, moveFocus, nextFocus, runEscape, topScope, useFocusKeeper, useFocusScope, useGamepad } from './game/ui/panels/ui';
import { WaypointPanel } from './game/ui/panels/waypoint';
import './game/ui/theme.css';
import './game/ui/panels/iron.css';
import './game/ui/panels/ui.css';
import './game/ui/panels/character.css';
import './game/ui/panels/skills.css';
import './game/ui/panels/screens.css';
import './game/ui/panels/word.css';

type Screen = PanelId | 'loading' | 'summary' | null;
/** Screens that only a decision ends. */
const FINAL: ReadonlySet<Screen> = new Set<Screen>(['loading', 'title', 'death', 'summary']);
/** Screens that the game opens in the middle of a fight. */
const SUDDEN: ReadonlySet<Screen> = new Set<Screen>(['death', 'summary']);
const isSheet = (s: Screen): boolean => s === 'settings' || s === 'help';

function screenOf(api: GameApi): Screen {
  if (api.loading < 1) return 'loading';
  if (api.summary && !isSheet(api.panel)) return 'summary';
  return api.panel;
}

export function App({ api }: { api: GameApi }): ReactNode {
  useGame(api);
  const root = useRef<HTMLDivElement>(null);
  const screen = screenOf(api);
  const close = useClose(api, screen);
  useGamepad(root, screen !== null && screen !== 'loading', close);
  useKeys(root, screen, close);
  useFocusKeeper(root);
  useEffect(() => {
    void warmItemArt();
    void askLayout();
    // The HUD's forged cursor, also over the panels.
    const image = (kind: CursorKind): string => `image-set(url(${paintCursor(kind, 1).toDataURL()}) 1x, url(${paintCursor(kind, 2).toDataURL()}) 2x) 2 2`;
    root.current!.style.setProperty('--cursor', `${image('point')}, default`);
    root.current!.style.setProperty('--cursor-use', `${image('use')}, pointer`);
  }, []);
  // Not before the title has asked for its own pictures. Of both heroes, because the character panel changes between them.
  const titled = screen === 'title';
  useEffect(() => {
    if (titled) api.profile.equipped.forEach((gear, classId) => warmOutfit(classId, gear[EquipSlot.Helm]?.base ?? null, gear[EquipSlot.Armor]?.base ?? null));
  }, [api, titled]);
  return (
    <GameContext value={api}>
      <div ref={root} className="mg" onContextMenu={(e) => e.preventDefault()}>
        {screen && <Scope key={screen} sudden={SUDDEN.has(screen)}>{render(api, screen, close)}</Scope>}
      </div>
    </GameContext>
  );
}

function render(api: GameApi, screen: NonNullable<Screen>, close: () => void): ReactNode {
  switch (screen) {
    case 'loading': return <LoadingScreen progress={api.loading} />;
    case 'title': return <TitleScreen />;
    case 'summary': return api.summary && <SummaryScreen run={api.summary} />;
    case 'death': return <DeathScreen />;
    case 'pause': return <PauseMenu onClose={close} />;
    case 'settings': return <SettingsPanel onClose={close} />;
    case 'help': return <HelpPanel onClose={close} />;
    case 'character': return <CharacterPanel onClose={close} />;
    case 'smith': return <SmithPanel onClose={close} />;
    case 'stash': return <StashPanel onClose={close} />;
    case 'waypoint': return <WaypointPanel onClose={close} />;
    case 'skills': return <SkillTree onClose={close} />;
    case 'paragon': return <ParagonBoard onClose={close} />;
  }
}

/** Mounts per screen, so focus moves in when it opens and back out when it closes. */
function Scope({ sudden, children }: { sudden: boolean; children: ReactNode }): ReactNode {
  const ref = useFocusScope<HTMLDivElement>(sudden);
  return <div ref={ref} className="scope" tabIndex={-1} data-scope data-sudden={sudden || undefined}>{children}</div>;
}

/** Settings and controls go back to the menu they came from, everything else back to the game. */
function useClose(api: GameApi, screen: Screen): () => void {
  const last = useRef<Screen>(screen);
  const back = useRef<PanelId | null>(null);
  useEffect(() => {
    const from = last.current;
    last.current = screen;
    if (from === screen) return;
    if (!isSheet(screen)) back.current = null;
    else if (from === 'pause' || from === 'title') back.current = from;
    if (from !== 'loading' && screen !== 'loading') api.playUi(screen ? CUE.open : CUE.close);
  }, [api, screen]);
  return useCallback(() => {
    if (runEscape() || FINAL.has(screen)) return;
    api.openPanel(isSheet(screen) ? back.current : null);
  }, [api, screen]);
}

function useKeys(root: RefObject<HTMLDivElement | null>, screen: Screen, close: () => void): void {
  useEffect(() => {
    if (screen === null) return;
    // In the capture phase, before core/input.ts: with a panel open, Esc closes it and never opens the pause menu.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!e.repeat) close();
        return;
      }
      // The focus is outside after a click on the bare page: Tab and the arrows bring it back.
      const dir = ARROWS[e.key];
      if ((!dir && e.key !== 'Tab') || root.current!.contains(document.activeElement)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (dir) moveFocus(topScope(root.current!), dir);
      else nextFocus(topScope(root.current!), e.shiftKey);
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, [root, screen, close]);
}
