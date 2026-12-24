import { BASES } from '@/game/systems/item-gen';
import { effigyPicture, itemPicture } from '@/game/ui/panels/item-art';

/** Contact sheet of every item picture (cell size and large) and both effigies. ?only=figures|items */
const only = new URLSearchParams(location.search).get('only');
const t0 = performance.now();
const show = (c: HTMLCanvasElement, h: number, bg: string): void => {
  const copy = document.createElement('canvas');
  copy.width = c.width;
  copy.height = c.height;
  copy.getContext('2d')!.drawImage(c, 0, 0);
  copy.style.cssText = `height:${h}px;background:${bg};margin:3px;vertical-align:top`;
  document.body.append(copy);
};
const rust = 'linear-gradient(#2a120a,#5c250d)';
if (only !== 'items') for (const k of [0, 1]) show(effigyPicture(k), 700, 'radial-gradient(circle at 50% 30%,#2c241c,#0b0c0c 70%)');
if (only !== 'figures') {
  for (const b of BASES) show(itemPicture(b.id), 190, rust);
  document.body.append(document.createElement('br'));
  for (const b of BASES) show(itemPicture(b.id), 54, rust);
}
(window as unknown as Record<string, unknown>).__ms = performance.now() - t0;
(window as unknown as Record<string, unknown>).__ready = true;
