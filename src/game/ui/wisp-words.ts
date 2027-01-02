import { ENEMIES, WISPS } from '../sim/tuning';
import type { WispSim, World } from '../sim/world';
import { basinShare } from '../sim/wisps';

/** Everything the interface says about the grave lights of an undervault (docs/grave-lights.md). */
const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five'] as const;
const some = (n: number): string => `${COUNT[n] ?? n} light${n === 1 ? '' : 's'}`;
/** The first name of the great enemy behind the gate. */
const foe = (w: World): string => ENEMIES[w.level.boss?.type ?? 0]!.name.split(',')[0]!;
const less = (lights: number): string => `${Math.round((1 - basinShare(lights)) * 100)}% less life`;

/** The first of a run. Later ones only show in the tracker. */
export const WISP_RISES = { kicker: 'A grave light goes with you', title: 'Lead it out of here', note: 'Low life puts one out' } as const;
export const WISP_OUT = 'A grave light goes out.';
export const wispsSet = (w: World): { kicker: string; title: string } => ({ kicker: 'Set on the still water', title: `${foe(w)} has ${less(w.wisps.set)}.` });
/** On the card of the last chest. */
export const ledHome = (n: number): string => `${some(n)} led home`;

/** The line of the tracker, '' while there is nothing to say. */
export function wispLine(s: WispSim): string {
  if (s.set > 0) return `${some(s.set)} on the water`;
  if (s.home > 0) return ledHome(s.home);
  return s.count > 0 || s.lost > 0 ? `Grave lights ${s.count} of ${WISPS.most}` : '';
}

/** What he chooses between at the basin. */
export const basinChoice = (w: World): { title: string; set: [string, string]; lead: [string, string] } => {
  const n = w.wisps.count;
  const gifts = n * WISPS.gifts;
  return {
    title: `${some(n)} with you`,
    set: ['Set down', `${foe(w)} has ${less(n)}, whatever comes`],
    lead: ['Lead on', `${gifts} more gift${gifts === 1 ? '' : 's'} in the last chest, if ${n === 1 ? 'it burns' : 'they burn'} till then`],
  };
};
