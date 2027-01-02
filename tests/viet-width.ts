import { readFileSync } from 'node:fs';

/** What scripts/fonts/viet.py measured in the finished font: thousandths of the letter size. */
export interface VietMetrics {
  /** SHA-256 of the font it was measured in. */
  font: string;
  /** What the font says of its own height, above and below the line. A browser puts the text by these two. */
  line: readonly [number, number];
  /** How far the letters reach up and down, and the brackets, which hang deeper. */
  highest: Record<Weight, number>;
  lowest: Record<Weight, number>;
  'deepest sign': Record<Weight, number>;
  /** The least room between the two accents of a letter, and between an accent and the letter before it. */
  'between accents': Record<Weight, number>;
  'beside accents': Record<Weight, number>;
  width: Record<Weight, Record<string, number>>;
  /** Letters on the left, then letters on the right, then what the pair gains at 400, 600 and 700. */
  kern: Record<string, Record<string, readonly [number, number, number]>>;
}
type Weight = 400 | 600 | 700;
export const VIET = JSON.parse(readFileSync(new URL('./fixtures/viet-metrics.json', import.meta.url), 'utf8')) as VietMetrics;

const pairs = new Map<string, readonly [number, number, number]>();
for (const [left, row] of Object.entries(VIET.kern)) for (const [right, gain] of Object.entries(row)) for (const a of left) for (const b of right) pairs.set(a + b, gain);

/**
 * How wide a browser sets `text`, in the unit of `size`. `track` is the letter-spacing in em; the browser adds it after the last letter too.
 * A page moves some words closer to the space between them, a canvas never does. This takes the wider of the two. On 1,149 texts it was
 * what Chromium measures, to a hundredth of the letter size.
 */
export function vietWidth(text: string, size: number, weight: Weight = 400, track = 0): number {
  const at = ([400, 600, 700] as const).indexOf(weight);
  const signs = [...text];
  const width = signs.reduce((sum, sign, i) => {
    const own = VIET.width[weight][sign];
    if (own === undefined) throw new Error(`the font has no ${sign} (${text})`);
    const next = signs[i + 1];
    const gain = (next !== undefined && pairs.get(sign + next)?.[at]) || 0;
    return sum + own + (sign === ' ' || next === ' ' ? Math.max(0, gain) : gain);
  }, 0);
  return (width / 1000 + signs.length * track) * size;
}
