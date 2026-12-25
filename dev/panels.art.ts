import { BASES } from '@/game/systems/item-gen';
import { itemPicture } from '@/game/ui/panels/item-art';

/** Contact sheet of every item picture, large and in the size of a cell. */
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
for (const b of BASES) show(itemPicture(b.id), 190, rust);
document.body.append(document.createElement('br'));
for (const b of BASES) show(itemPicture(b.id), 54, rust);
(window as unknown as Record<string, unknown>).__ms = performance.now() - t0;
(window as unknown as Record<string, unknown>).__ready = true;
