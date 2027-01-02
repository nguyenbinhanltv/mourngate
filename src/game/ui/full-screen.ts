import { useSyncExternalStore } from 'react';
import { OWN_FULL_SCREEN } from '../core/portal';

/** False where the browser, the page around the game or the portal does not want it: then there is no switch either. */
export const canFillScreen = (): boolean => OWN_FULL_SCREEN && document.fullscreenEnabled;

const filled = (): boolean => document.fullscreenElement !== null;
const follow = (tell: () => void): (() => void) => {
  document.addEventListener('fullscreenchange', tell);
  return () => document.removeEventListener('fullscreenchange', tell);
};
/** True while the game fills the screen. Follows Esc and the browser too, which may end it at any time. */
export const useFilledScreen = (): boolean => useSyncExternalStore(follow, filled);

/** Rejects when the browser refuses, as it does for a press on a gamepad. */
export async function fillScreen(on: boolean): Promise<void> {
  if (!on) return document.exitFullscreen();
  await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
  // Esc closes panels here. Where the browser lends it to us, holding it down is what ends the full screen.
  const { keyboard } = navigator as Navigator & { keyboard?: { lock?(keys: string[]): Promise<void> } };
  await keyboard?.lock?.(['Escape']).catch(() => {});
}
