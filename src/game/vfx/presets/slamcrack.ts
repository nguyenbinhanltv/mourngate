import { mix, vec2 } from 'three/tsl';
import { E } from '../particles';
import { DANGER, decal, easeOut, emit, emitRing, light, line, noise, preset, punch, ramp, rgb, span, ss, TAU, type F, type V2, type V3 } from '../shared';
import { look as on } from '../../render/uniforms';
import { charred, cracks } from './looks';

/** A heavy blow on the floor. `variant` 1 = cone of half angle `power` around the yaw, else a full circle. */
export default preset({
  id: 'slamcrack', duration: 1.5, impactAt: 0, pool: 4,
  build(b) {
    b.ground('cracks', {
      reach: 1.15,
      look(g) {
        const m = g.q.mul(g.radius) as V2;
        const rag = noise(m.mul(0.13).add(g.seed) as V2).r.sub(0.5) as F;
        const wedge = ss(g.power.add(0.1) as F, g.power.sub(0.12) as F, g.a.abs().add(rag.mul(0.3)) as F).max(ss(0.6, 0.4, g.variant));
        const f = easeOut(g.p, 0, 0.1, 2);
        const area = ss(f.mul(1.05) as F, f.mul(0.8) as F, g.r.add(rag.mul(0.35)) as F).mul(wedge) as F;
        // Burns for 0.6 s and dies within the next 0.35 s (eruption-life), from the rim to the middle.
        const cool = span(g.p, g.r.mul(-0.05).add(0.48) as F, 0.7).oneMinus() as F;
        // Rays from the point of impact on top of the slab cracks: the eye finds the centre at once.
        const ray = noise(vec2(g.a.div(TAU).mul(2).add(rag.mul(0.05)), g.r.mul(0.09).add(g.seed)) as V2).g;
        const net = cracks(m, g.seed, cool).add(ss(0.72, 0.95, ray).mul(ss(1, 0.35, g.r))).clamp(0, 1) as F;
        const flash = punch(g.p, 0.006, 0.006, 0.1, 2).mul(ss(0.42, 0, g.r)).mul(wedge).mul(0.8);
        const crest = line(g.r, f, 0.035).mul(punch(g.p, 0.01, 0.01, 0.12, 1)).mul(wedge).mul(0.2);
        // Below the white end of the ramp: bloom of a hotter net reddens the slabs between the cracks as well.
        const heat = net.mul(area).mul(cool.pow(1.3)).mul(0.66).add(flash).add(crest).clamp(0, 1) as F;
        const char = charred(m, g.r, g.a, g.seed, net.mul(area) as F);
        const cover = mix(area.mul(ss(1.05, 0.2, g.r)).mul(0.82), char.cover.mul(wedge).mul(ss(f.mul(1.3) as F, f.mul(0.9) as F, g.r)), on('charred'));
        return { glow: ramp(heat, DANGER), paint: mix(rgb(0x0a0706), char.paint, on('charred')) as V3, alpha: cover.mul(ss(1, 0.7, g.p)) as F };
      },
    });
    b.cue(0, (i) => {
      // Longer than the flash of `preset.light`: the floor stays lit while the lava burns.
      light(i.x, 1.5, i.z, 0xffa070, 22, 7, 1);
      const k = Math.sqrt(i.radius / 2.6);
      const cone = i.variant === 1;
      if (cone) {
        for (let n = 0; n < 9; n++) {
          const a = i.yaw + (n / 8 - 0.5) * 2 * i.power * 0.9;
          const r = i.radius * (n % 2 ? 0.8 : 0.5);
          const x = i.x + Math.sin(a) * r;
          const z = i.z + Math.cos(a) * r;
          emit(E.dust, x, 0.15, z, 2, Math.sin(a), 0.2, Math.cos(a), 1.1 * k);
          emit(E.stone, x, 0.1, z, 2, Math.sin(a), 0.8, Math.cos(a), 0.9);
          emit(E.dangerSpark, x, 0.1, z, 2, Math.sin(a), 0.6, Math.cos(a), 0.9);
        }
        return;
      }
      emitRing(E.dust, i.x, 0.15, i.z, i.radius * 0.5, 8, 1, 0.3, 1.1 * k);
      emitRing(E.stone, i.x, 0.1, i.z, i.radius * 0.35, 18, 0.7, 1, 1.1 * k);
      emitRing(E.dangerSpark, i.x, 0.2, i.z, i.radius * 0.3, 18, 1, 0.8, 1.1 * k);
      decal('crack', i.x, i.z, i.yaw, i.radius * 1.1);
    });
    b.stream(0.03, 0.6, 20, (i) => {
      if (i.variant !== 1) emitRing(E.dangerEmber, i.x, 0.05, i.z, i.radius * 0.5, 1, 0.1, 1, 0.9);
    });
  },
});
