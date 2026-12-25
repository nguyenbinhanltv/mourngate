import { BoxGeometry } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { lattice, latticeX, latticeZ, ledges, outline, reader, soften, widen, type Lattice, type Outline } from '@/game/render/brink';

const INSETS = [0, 0.3, 0.8];
const everywhere = (): boolean => true;

function held(l: Lattice, on: (x: number, z: number) => boolean): Float32Array {
  return Float32Array.from({ length: l.nx * l.nz }, (_, k) => (on(latticeX(l, k), latticeZ(l, k)) ? 1 : 0));
}
/** The outline as closed rings of points. */
function rings({ points, runs }: Outline): [number, number][][] {
  const next = new Map<number, number>();
  for (let r = 0; r < runs.length; r += 2) next.set(runs[r]!, runs[r + 1]!);
  const out: [number, number][][] = [];
  while (next.size > 0) {
    const ring: [number, number][] = [];
    let k = next.keys().next().value as number | undefined;
    while (k !== undefined && next.has(k)) {
      const to = next.get(k)!;
      next.delete(k);
      ring.push([points[k * INSETS.length * 2]!, points[k * INSETS.length * 2 + 1]!]);
      k = to;
    }
    out.push(ring);
  }
  return out;
}
/** For every point of a ring: how far the outline goes on from there within `off` metres of a straight line. Ascending. */
function straights(ring: readonly [number, number][], off: number): number[] {
  return ring.map(([ax, az], a) => {
    let best = 0;
    for (let n = 1; n < ring.length; n++) {
      const [bx, bz] = ring[(a + n) % ring.length]!, len = Math.hypot(bx - ax, bz - az);
      for (let m = 1; m < n; m++) {
        const [px, pz] = ring[(a + m) % ring.length]!;
        if (Math.abs((bx - ax) * (az - pz) - (ax - px) * (bz - az)) / len > off) return best;
      }
      best = len;
    }
    return best;
  }).sort((x, y) => x - y);
}

describe('outline of snow', () => {
  const l = lattice(-8, -8, 8, 8);
  const slab = outline(l, held(l, (x, z) => Math.abs(x) < 5 && Math.abs(z) < 4), INSETS, 61, everywhere);

  it('closes round what carries the snow and reaches a little past it', () => {
    const [ring, ...rest] = rings(slab);
    expect(rest).toEqual([]);
    for (const [x, z] of ring!) {
      const past = Math.max(Math.abs(x) - 5, Math.abs(z) - 4);
      expect(past).toBeLessThan(0.6);
      expect(past).toBeGreaterThan(-0.9);
    }
    expect(slab.inside(0, 0)).toBeGreaterThan(3);
    expect(slab.inside(7, 0)).toBeLessThan(-1);
  });
  it('has no straight edge, though what carries it has', () => {
    const runs = straights(rings(slab)[0]!, 0.015);
    expect(runs[Math.floor(runs.length * 0.9)]!).toBeLessThan(0.43);
    expect(runs.at(-1)!).toBeLessThan(0.8);
  });
  it('leaves no shards and no pinholes', () => {
    const speckled = outline(l, held(l, (x, z) => (Math.abs(x) < 5 && Math.abs(z) < 4 && Math.hypot(x, z) > 0.5) || Math.hypot(x - 6.8, z - 6.8) < 0.5), INSETS, 61, everywhere);
    expect(rings(speckled)).toHaveLength(1);
  });
  it('walks inwards from the outline and never out of it again', () => {
    for (let k = 0; k < slab.points.length; k += INSETS.length * 2) {
      for (let n = 1; n < INSETS.length; n++) expect(slab.inside(slab.points[k + n * 2]!, slab.points[k + n * 2 + 1]!)).toBeGreaterThan(0.05);
    }
  });
});

describe('snow on stones', () => {
  const l = lattice(-3, -3, 3, 3);
  it('lies on the flat faces of a placed piece only, and knows its highest corners', () => {
    const tops = new Map<number, number>();
    let peak = -Infinity;
    ledges(l, new BoxGeometry(2, 1, 1), { piece: 'cliff_a', x: 0.5, y: -1, z: 0, rotY: Math.PI / 2 }, (k, y) => tops.set(k, y), (_, y) => { peak = Math.max(peak, y); });
    expect(peak).toBeCloseTo(-0.5);
    expect(tops.size).toBeGreaterThan(40);
    for (const [k, y] of tops) {
      expect(y).toBeCloseTo(-0.5);
      // Turned by a quarter: a metre wide, two metres deep.
      expect(Math.abs(latticeX(l, k) - 0.5)).toBeLessThan(0.51);
      expect(Math.abs(latticeZ(l, k))).toBeLessThan(1.01);
    }
  });
  it('rises to a single stone in full after the brush has gone over it', () => {
    const stone = new Float32Array(l.nx * l.nz), at = 15 * l.nx + 15;
    stone[at] = 0.3;
    const top = reader(l, soften(l, widen(l, stone)));
    expect(top(latticeX(l, at) + 0.2, latticeZ(l, at) - 0.2)).toBeCloseTo(0.3);
    expect(top(latticeX(l, at) + 2.4, latticeZ(l, at))).toBe(0);
  });
});
