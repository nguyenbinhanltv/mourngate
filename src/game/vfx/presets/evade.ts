import { ClassId } from '../../core/ids';
import { E } from '../particles';
import { emit, emitRing, preset } from '../shared';

/** A scuff of dust where the hero leaves: the reference shows neither a plume nor ghost copies. The Rimebinder leaves frost instead. */
export default preset({
  id: 'evade', duration: 0.3, impactAt: 0, pool: 4,
  build(b) {
    b.cue(0, (i) => {
      const frost = i.variant === ClassId.Rimebinder;
      emitRing(frost ? E.mist : E.dust, i.x, 0.06, i.z, 0.25, 4, 0.4, 0.05, 0.5);
      if (frost) emit(E.frostMote, i.x, 0.5, i.z, 10, i.dx, 0.4, i.dz, 1);
      else emit(E.stone, i.x, 0.05, i.z, 4, -i.dx, 0.7, -i.dz, 0.5);
    });
  },
});
