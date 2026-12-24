import { createContext, useCallback, useContext, useSyncExternalStore } from 'react';
import type { GameApi } from '../api';

export const GameContext = createContext<GameApi | null>(null);

/**
 * Re-renders the caller whenever GameApi.version changes. The profile behind the api is mutated in place, so read it
 * during render and never keep it in a memo without `api.version` in the dependencies.
 * Pass the api at the root; panels below <GameContext> call useGame() without arguments.
 */
export function useGame(api?: GameApi): GameApi {
  const fromContext = useContext(GameContext);
  const game = api ?? fromContext;
  if (!game) throw new Error('useGame: no GameApi in context');
  const subscribe = useCallback((cb: () => void) => game.subscribe(cb), [game]);
  useSyncExternalStore(subscribe, () => game.version);
  return game;
}
