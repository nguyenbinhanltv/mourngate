import { makeCanvas, type Ctx } from './icons';

/* Pictures of items that the artists baked, shared by the panels and the pickup tray. */
const ICON_URL = `${import.meta.env.BASE_URL}assets/ui/items/`;
/** Empty rim of the artist's pictures, as a part of the side. */
const RIM = 0.04;
/** Steps of light above the wall at which a pixel of the item covers the cell completely. */
const SOLID = 42;

/** Light of the wall that the artist puts behind every item: a dim pool around the middle (tools/blender/env/props_items.py). */
function wallLight(x: number, y: number): number {
  return 11 + 47 * Math.max(0, Math.min(1, 1.12 - Math.hypot(x * 1.02, y + 0.06) * 0.86)) ** 1.25;
}

/**
 * On the rarity colour a picture with its own wall would look like a sticker. What is no brighter than the wall lets
 * the cell through, so dark iron takes on the colour behind it. A picture that is cut out already stays as it is.
 */
function liftOffWall(c: Ctx): void {
  const { width, height } = c.canvas;
  const image = c.getImageData(0, 0, width, height);
  const { data } = image;
  if (data[3]! < 255) return;
  const side = 1 - 2 * RIM;
  for (let p = 0, y = 0; y < height; y++) {
    for (let x = 0; x < width; x++, p += 4) {
      const wall = wallLight((x / width * 2 - 1) * side, (y / height * 2 - 1) * side);
      const t = Math.max(0, Math.min(1, (Math.max(data[p]!, data[p + 1]!, data[p + 2]!) - wall * 1.12) / SOLID));
      data[p + 3] = 255 * t * (2 - t);
    }
  }
  c.putImageData(image, 0, 0);
}

/** The artist's picture of an item, at most `maxHeight` pixels high, or null. A missing file may answer with the app's HTML, so the type decides. */
export async function loadItemFile(base: string, maxHeight: number): Promise<HTMLCanvasElement | null> {
  try {
    const res = await fetch(`${ICON_URL}${base}.webp`);
    if (!res.ok || !res.headers.get('content-type')?.startsWith('image/')) return null;
    const image = await createImageBitmap(await res.blob());
    const k = Math.min(1, maxHeight / image.height);
    const { width, height } = image;
    const c = makeCanvas(Math.round(width * k), Math.round(height * k));
    c.imageSmoothingQuality = 'high';
    c.drawImage(image, width * RIM, height * RIM, width * (1 - 2 * RIM), height * (1 - 2 * RIM), 0, 0, c.canvas.width, c.canvas.height);
    image.close();
    liftOffWall(c);
    return c.canvas;
  } catch {
    return null;
  }
}
