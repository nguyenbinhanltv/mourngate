import type { ContractDef } from '@/contracts/level';
import { ContractBeat, ContractEnd, ContractKind, ContractState } from '../core/ids';
import { inGrave, packsToNail, purseNow } from '../sim/contracts';
import { Encounter, Objective } from '../sim/director';
import { CONTRACT } from '../sim/tuning';
import type { World } from '../sim/world';
import { eliteName } from './nameplates';

/** Everything the interface says about a contract (docs/contracts.md). */
export interface ContractWords {
  /** Over its rows in the tracker. */
  title: string;
  /** The banner: what to do, and below it what makes it hard. */
  ask: string;
  hint: string;
  /** On the card when it is kept. */
  paid: string;
}

/** Over everything the ringers say, and the mark of a contract on the map. */
export const RINGERS_ASK = 'The ringers ask';
export const CONTRACT_MARK = 'Contract';

/** By ContractKind. */
export const CONTRACT_WORDS: readonly ContractWords[] = [
  { title: 'One Toll', ask: `Ring a bell. Lay ${CONTRACT.toll.goal} to rest before it falls silent.`, hint: 'Its own dead are too few. Ring where a pack stands.', paid: 'One toll was enough' },
  { title: 'The Nailed Lid', ask: 'Open the nailed coffin and lay him to rest.', hint: 'Each nail that falls makes him and his purse grow.', paid: 'The lid lies open' },
  { title: 'Three on One Rope', ask: 'Lay all three to rest before the rope pulls them up.', hint: 'Its clock starts with the first who falls.', paid: 'The rope lies slack' },
  { title: 'An Open Grave', ask: 'Lead the Hauler to the open grave and bury him there.', hint: 'Wherever else he falls, he gets up again.', paid: 'The grave is closed' },
];
/** The card when it is kept. The last line matters: nobody finds the purse where he stands. */
export const CONTRACT_PAID = { kicker: 'The ringers pay', where: 'The great enemy guards your purse' } as const;
/** The card at his chest, minutes later: this part of it was earned. */
export const PURSE_FOUND = { icon: 'contract', kicker: 'The ringers keep their word', title: 'Their purse is yours' } as const;

/** By Purse. */
const PURSE_WORDS = ['thin', 'full', 'heavy'] as const;

/** By ContractEnd. None for the great enemy: his card and his gate take the place, and the tracker gives the reason. */
const LOST: Readonly<Record<number, string>> = {
  [ContractEnd.NoBell]: 'No bell is left to ring.',
  [ContractEnd.HeroFell]: 'He pulls the lid shut.',
  [ContractEnd.Astray]: 'He lies where he fell. The grave stays open.',
};
export const lostLine = (why: number): string => LOST[why] ?? '';
/** The three on the rope outlive the hero, but he has to begin again. */
export const ROPE_SINKS = 'They sleep again, whole. Their purse is thin.';

/** The Hauler too. */
export const HAULER_WAITS = 'He waits where he stood, whole. His purse is thin.';

/** The line at the top when something moves in it; the first fall on the rope is told by its clock. `v` as in Ev.ContractBeat. */
export function beatLine(beat: number, v: number, kind: number = ContractKind.Rope): string {
  if (kind === ContractKind.Grave) return beat === ContractBeat.Fall ? 'This is not his grave.' : beat === ContractBeat.Rise ? 'He gets up again.' : '';
  if (beat === ContractBeat.Nail) return 'A pack is buried. A nail falls from his lid.';
  if (beat === ContractBeat.Rise) return 'The rope pulls them up.';
  return beat === ContractBeat.Silent ? `The bell fell silent at ${v}. Another still hangs.` : '';
}

/** Below the name of the coffin, by nails that still hold. */
export const NAIL_WORDS: readonly string[] = ['No nail holds', '1 nail holds', '2 nails hold', '3 nails hold'];

export type ContractRow = readonly [text: string, value: string];

/** Rows of the tracker at most: what to do, how far it is, what it pays, and until when. */
export const CONTRACT_ROWS = 4;

/** What the tracker says about the contract of this level now. */
export function contractRows(w: World): ContractRow[] {
  const def = w.level.contract!;
  const { state } = w.contract;
  const purse = PURSE_WORDS[purseNow(w)]!;
  if (state === ContractState.Kept) return [['Your purse waits', purse]];
  if (state === ContractState.Lost) return [[lostWhy(w, def), ''], ['The ringers pay nothing', '']];
  const rows = ROWS[def.kind]!(w, def, purse);
  if (w.director.objective === Objective.Boss) rows.push(['Until the great enemy wakes', '']);
  return rows;
}

/** Once the great enemy is there, nothing else ends a contract any more. */
function lostWhy(w: World, def: ContractDef): string {
  if (w.director.encounter !== Encounter.Waiting) return 'The great enemy woke first';
  if (w.contract.count >= CONTRACT.grave.rises && def.kind === ContractKind.Grave) return 'He lies beside his grave';
  return def.kind === ContractKind.Toll ? `Only ${w.contract.count} of ${CONTRACT.toll.goal} lay still` : 'You fell before he did';
}

/** By ContractKind. */
const ROWS: readonly ((w: World, def: ContractDef, purse: string) => ContractRow[])[] = [
  (w, _, purse) => [
    [w.contract.state === ContractState.Running ? 'Laid to rest in this toll' : 'Ring a bell, lay to rest', `${w.contract.count}/${CONTRACT.toll.goal}`],
    ['The purse', purse],
  ],
  (w, def, purse) => {
    if (w.contract.state === ContractState.Running) return [[`Bury ${eliteName(def.seed)}`, ''], ['His purse', purse]];
    const packs = packsToNail(w);
    return [['Nails gone', `${w.contract.count}/${CONTRACT.lid.nails}`], ...(packs > 0 ? [['Packs to the next nail', String(packs)] as const] : []), ['His purse, opened now', purse]];
  },
  ({ contract: { down } }, _, purse) => [['Still on their feet', `${down.filter((lies) => !lies).length}/${down.length}`], ['Their purse', purse]],
  (w, def, purse) => {
    const { awake, clock, count, x, z } = w.contract;
    const task: ContractRow = !awake ? ['Wake the Hauler', ''] : clock > 0 ? ['He gets up again', ''] : inGrave(w) ? ['Lay him to rest here', ''] : ['Lead him to his grave', `${Math.ceil(Math.hypot(x[0]! - def.x, z[0]! - def.z) - CONTRACT.grave.reach)} m`];
    return [task, ['Falls he gets up from', String(Math.max(0, CONTRACT.grave.rises - count))], ['His purse', purse]];
  },
];
