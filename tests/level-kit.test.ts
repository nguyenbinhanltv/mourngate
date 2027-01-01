import { Vector3 } from 'three/webgpu';
import { describe, expect, it, vi } from 'vitest';
import { KIT, LATE_KIT, type KitPieceId } from '@/contracts/kit';
import { createKit, dealLooks } from '@/game/render/kit-loader';
import { buildMourngate } from '@/game/systems/levels/mourngate';

const kit = createKit(new Map());
const IDS = Object.keys(KIT) as KitPieceId[];

describe('kit stand-ins', () => {
  it('covers every piece of the contract', () => {
    expect(kit.missing.length).toBe(IDS.length);
    for (const id of IDS) expect(kit.get(id).parts[0]!.geometry.index!.count, id).toBeGreaterThan(0);
  });

  it('winds triangles towards their normals', () => {
    const [a, b, c, n, m, t] = Array.from({ length: 6 }, () => new Vector3()) as [Vector3, Vector3, Vector3, Vector3, Vector3, Vector3];
    for (const id of IDS) {
      const g = kit.get(id).parts[0]!.geometry;
      const p = g.getAttribute('position'), q = g.getAttribute('normal'), ix = g.index!;
      let bad = 0, area = 0;
      for (let i = 0; i < ix.count; i += 3) {
        const [i0, i1, i2] = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)];
        a.fromBufferAttribute(p, i0);
        b.fromBufferAttribute(p, i1).sub(a);
        c.fromBufferAttribute(p, i2).sub(a);
        n.crossVectors(b, c);
        m.set(0, 0, 0);
        for (const k of [i0, i1, i2]) m.add(t.fromBufferAttribute(q, k));
        area += n.length();
        if (n.dot(m) < 0) bad += n.length();
      }
      expect(bad / area, id).toBeLessThan(0.05);
    }
  });

  it('keeps to the contract size', () => {
    for (const id of IDS) {
      const { min, max } = kit.get(id);
      const [w, d, h] = KIT[id].size;
      const flat = max.y <= 0.13 || id.startsWith('arena');
      // Its pole leans by design.
      if (id === 'banner_field') continue;
      expect(max.x - min.x, `${id} width`).toBeLessThan(w * 1.25 + 0.15);
      expect(max.z - min.z, `${id} depth`).toBeLessThan(d * 1.4 + 0.25);
      if (!flat) expect(max.y, `${id} height`).toBeGreaterThan(h * 0.6);
      expect(max.y, `${id} height`).toBeLessThan(h * 1.25 + 0.15);
    }
  });

  it('gives fire pieces their flames', () => {
    for (const id of ['brazier', 'torch_wall', 'candelabra', 'candles_a', 'candles_b', 'lantern_floor'] as const) expect(kit.get(id).flames.length, id).toBeGreaterThan(0);
  });
});

describe('looks dealt out by the picture', () => {
  const props = buildMourngate().props.filter((p): p is typeof p & { piece: KitPieceId } => p.piece in KIT);
  const dealt = dealLooks(props);

  it('changes the look and nothing else', () => {
    expect(dealt.map((p) => ({ ...p, piece: '' }))).toEqual(props.map((p) => ({ ...p, piece: '' })));
    dealt.forEach((p, i) => {
      const { size, solid } = KIT[props[i]!.piece];
      expect(KIT[p.piece], p.piece).toMatchObject({ size, solid });
    });
  });

  it('lets the two low broken pillars take turns', () => {
    const low = dealt.filter((_, i) => props[i]!.piece === 'pillar_broken_b').map((p) => p.piece);
    expect(low.length).toBeGreaterThan(4);
    expect(low).toEqual(low.map((_, i) => (i % 2 ? 'pillar_broken_c' : 'pillar_broken_b')));
    expect(props.some((p) => p.piece === 'pillar_broken_c')).toBe(false);
  });
});

describe('late pieces', () => {
  const late = (Object.keys(KIT) as KitPieceId[]).filter((id) => LATE_KIT.includes(KIT[id].file));
  const some = [{ piece: late[0]! }, { piece: late[1]! }];

  it('are fetched once, when a level needs them or the title has time, and never for a level without them', async () => {
    const fetchLate = vi.fn(async () => null);
    const k = createKit(new Map(), {}, fetchLate);
    expect(k.missing).not.toContain(late[0]);
    await k.need([{ piece: 'urn' }]);
    expect(fetchLate).not.toHaveBeenCalled();
    await k.prefetch();
    expect(fetchLate).toHaveBeenCalledTimes(LATE_KIT.length);
    await Promise.all([k.need(some), k.need(some)]);
    await k.need(some);
    await k.prefetch();
    expect(fetchLate).toHaveBeenCalledTimes(LATE_KIT.length);
    for (const id of late) expect(k.get(id).parts.length, id).toBeGreaterThan(0);
    expect(k.missing.filter((id) => id === late[0])).toHaveLength(1);
    k.dispose();
  });

  it('are asked for again when they did not arrive, and the level hears of it', async () => {
    let calls = 0;
    const k = createKit(new Map(), {}, async () => { if (++calls < 3) throw new Error('lost'); return null; });
    await k.prefetch();
    await expect(k.need(some)).rejects.toThrow('lost');
    await k.need(some);
    expect(calls).toBe(3);
    expect(k.get(late[0]!).standIn).toBe(true);
    k.dispose();
  });
});
