import { useMemo, useState, type ReactNode } from 'react';
import type { DailyDescent, Place, RunOptions } from '../../api';
import { page } from '../../core/portal';
import { Rng } from '../../core/rng';
import { FULL } from '../../systems/strength';
import { TIERS, dungeonAffixesOf, isTierUnlocked, monsterLevel, rollDungeonAffixes, type DungeonAffixDef, type DungeonAffixId } from '../../systems/tiers';
import { STATION_NAMES } from '../loot-labels';
import { useGame } from '../use-game';
import { Glyph, Payment, Rail, Rule, type GlyphName } from './art';
import { CopyLine } from './copy-line';
import { DAILY_NAME, dayName, markVerdict, nameOfRun, outcome, ROAD_NAMES, shareLine, YARD_NAME } from './run-text';
import { Btn, CLASSES, clock, CloseBtn, CUE, int, Strip, Tabs } from './ui';

/** The daily descent stands among the roads, although it is a descent like the others with everything fixed. So does the yard, which is none. */
type Road = Place | 'daily';
const ROADS: readonly { id: Road; name: string; glyph: GlyphName; line: string; text: string }[] = [
  { id: 'campaign', name: ROAD_NAMES.campaign, glyph: 'gate', line: 'From the gate to the last bell', text: 'Leave the town by the lower gate and follow the sunken road, chapel by chapel, to the thing that rings beneath it.' },
  { id: 'dungeon', name: ROAD_NAMES.dungeon, glyph: 'bones', line: 'New halls each time, with afflictions', text: 'The crypts under the town never stay in one shape. Clear the halls, open the inner gate, kill what sleeps behind it. Every pack you lay to rest sends a grave light with you: lead it out, or set it on the still water on your way.' },
  { id: 'daily', name: DAILY_NAME, glyph: 'moon', line: 'The same for everyone until midnight', text: 'The same halls, dead and afflictions all day, however often you go. Your first win on each difficulty pays extra. Help from the settings rests here.' },
  { id: 'bossrush', name: ROAD_NAMES.bossrush, glyph: 'bell', line: 'Every great enemy, one after another', text: 'No halls and no rest: the great ones step into the ring in turn. Your time is carved into the gate.' },
  { id: 'waves', name: ROAD_NAMES.waves, glyph: 'hourglass', line: 'Hold the ring until you fall', text: 'Wave after wave, each stronger than the one before. Between them the town\'s dead hold out candles: each gives something and asks for something. The vigil ends when you do.' },
  { id: 'yard', name: YARD_NAME, glyph: 'aim', line: 'Measure a weapon, a ring or a skill', text: 'A puppet of wax and sackcloth hangs behind the house of the ringers. It never falls and never strikes, and a tally counts what you do to it. Nothing is won or lost here. Your blows count the same on every difficulty, and what needs a dying foe does nothing.' },
];
const AFFLICTION_GLYPH: Readonly<Record<DungeonAffixId, GlyphName>> = {
  coldFloors: 'flake', volatileDead: 'flame', huntingStorm: 'aim', thinVeil: 'bones', famine: 'heart', heavyTithe: 'hourglass', swiftDead: 'boot', ironRanks: 'shield', bloodPrice: 'blood', longShadow: 'moon', swollenRanks: 'skull', whettedBlades: 'swords',
};
const times = (v: number): string => `×${v >= 10 ? v : v.toFixed(1)}`;
const newSeed = (): number => (Math.random() * 0x7fffffff) | 0;
const VIEWS = [{ id: 'roads', label: 'Roads' }, { id: 'history', label: 'Last runs' }] as const;

export function WaypointPanel({ onClose }: { onClose: () => void }): ReactNode {
  const [view, setView] = useState<(typeof VIEWS)[number]['id']>('roads');
  return (
    <div className="veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog roads" role="dialog" aria-modal="true" aria-labelledby="roads-title">
        <Rail className="dialog-rail" />
        <Strip id="roads-title">{STATION_NAMES.waypoint}</Strip>
        <CloseBtn onClose={onClose} />
        <Tabs label="Crossroads" active={view} onSelect={setView} tabs={VIEWS} />
        {view === 'roads' ? <Roads /> : <History />}
      </section>
    </div>
  );
}

function Roads(): ReactNode {
  const game = useGame();
  const p = game.profile;
  const [id, setId] = useState<Road>(game.run?.daily ? 'daily' : (game.run?.kind ?? 'campaign'));
  const [tier, setTier] = useState(Math.min(p.tier, p.tierUnlocked));
  const [seed, setSeed] = useState(newSeed);
  const road = ROADS.find((r) => r.id === id)!;
  const daily = game.daily(tier);
  // The run rolls its afflictions from the same seed, so the preview is a promise.
  const rolled = useMemo(() => dungeonAffixesOf(rollDungeonAffixes(new Rng(seed), tier)), [seed, tier]);
  const affixes = id === 'daily' ? dungeonAffixesOf(daily.afflictions) : id === 'dungeon' ? rolled : [];
  const reward = affixes.reduce((m, a) => m * (1 + a.reward), 1);
  const def = TIERS[tier]!;
  const mark = game.mark?.day === daily.day ? game.mark : null;
  /** The best descent of today on this difficulty, while the history still knows it. */
  const won = daily.best > 0 && p.history.find((r) => r.daily && r.victory && r.day === daily.day && r.tier === tier && Math.floor(r.time) === Math.floor(daily.best));
  const dead = id === 'daily' || id === 'yard' ? undefined : p.fallen[id];
  const start = (): void => {
    const opts: RunOptions = id === 'daily' ? { kind: 'dungeon', tier, daily: daily.day } : id === 'dungeon' ? { kind: id, tier, seed } : { kind: id, tier };
    void game.startRun(opts);
  };
  return (
    <>
      <div className="roads-in">
        <div className="roads-list" role="radiogroup" aria-label="Destination">
          {ROADS.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={r.id === id} data-autofocus={r.id === id || undefined} onClick={() => { game.playUi(CUE.click); setId(r.id); }} onDoubleClick={start}>
              <Glyph name={r.glyph} /><span><b>{r.name}</b><small>{r.id === 'daily' && mark ? `Your friend needed ${clock(mark.time)} on ${TIERS[mark.tier]!.name}` : r.line}</small></span>
            </button>
          ))}
          {game.run && game.run.kind !== 'campaign' && <Btn glyph="door" onClick={() => game.leaveRun()}>Return to Mourngate</Btn>}
        </div>
        <div className="road">
          <h3>{road.name}</h3>
          <p>{road.text}</p>
          {id !== 'campaign' && p.strength !== FULL && <p className="record">This road gives you all your skills back.</p>}
          {id === 'bossrush' && <p className="record">Best time <b>{p.bestBossRush > 0 ? clock(p.bestBossRush) : 'none yet'}</b></p>}
          {id === 'waves' && <p className="record">Longest vigil <b>{p.bestWave > 0 ? `wave ${p.bestWave}` : 'none yet'}</b></p>}
          {dead && <p className="record"><span>Your own dead lies there since {id === 'waves' ? 'wave' : 'round'} {dead.wave}</span><span><b><Payment ash={dead.ash} sigils={0} /></b></span></p>}
          {id === 'daily' && <p className="record"><span>Best time today: <b>{daily.best > 0 ? clock(daily.best) : 'none yet'}</b></span><DayReward reward={daily.reward} /></p>}
          {id === 'daily' && mark?.tier === tier && <p className="record"><span>Your friend's time: <b>{clock(mark.time)}</b></span><span>{daily.best > 0 ? <b>{markVerdict(mark, daily.best)}</b> : 'Not beaten yet'}</span></p>}
          <Rule />
          <div className="tiers" role="radiogroup" aria-label="Difficulty">
            {TIERS.map((t, i) => {
              const open = isTierUnlocked(p, i);
              return (
                <button key={t.id} type="button" role="radio" aria-checked={i === tier} disabled={!open} title={open ? t.text : 'Kill a great enemy on the tier before'} onClick={() => { game.playUi(CUE.click); setTier(i); }}>
                  {open ? <Glyph name="skull" /> : <Glyph name="lock" />}{t.name}
                </button>
              );
            })}
          </div>
          <p className="tier-text"><i>{def.text}</i></p>
          <dl className="tier-facts">
            <div><dt>Enemy level</dt><dd>{monsterLevel(p.level, tier)}</dd></div><div><dt>Life</dt><dd>{times(def.hp)}</dd></div>
            {id !== 'yard' && <><div><dt>Damage</dt><dd>{times(def.damage)}</dd></div><div><dt>Experience</dt><dd className="up">{times(def.xp * reward)}</dd></div><div><dt>Spoils</dt><dd className="up">{times(def.loot * reward)}</dd></div></>}
          </dl>
          {affixes.length > 0 && (
            <div className="afflictions">
              <h4>{id === 'daily' ? 'Afflictions of today' : 'Afflictions'}{id === 'dungeon' && <button type="button" onClick={() => { game.playUi(CUE.click); setSeed(newSeed()); }}><Glyph name="refund" />Other halls</button>}</h4>
              <Afflictions list={affixes} />
            </div>
          )}
        </div>
      </div>
      <footer className="actions">
        <Btn kind="blood" className="btn-big" onClick={start}>Set out</Btn>
        {id === 'daily' && won && <CopyLine key={tier} className="btn-big" line={shareLine(won, page())}>Copy for a friend</CopyLine>}
      </footer>
    </>
  );
}

/** The first win of the day on each difficulty pays. */
const DayReward = ({ reward }: { reward: DailyDescent['reward'] }): ReactNode => (reward
  ? <span className="open"><Glyph name="star" />First win today: <Payment {...reward} /></span>
  : <span><Glyph name="check" />Reward of the day taken</span>);

const Afflictions = ({ list }: { list: readonly DungeonAffixDef[] }): ReactNode => (
  <ul>{list.map((a) => <li key={a.id}><i className="affliction"><Glyph name={AFFLICTION_GLYPH[a.id]} /></i><span><b>{a.name}</b> <small className="up">+{int(a.reward * 100)}% rewards</small><br />{a.text}</span></li>)}</ul>
);

/** The last runs, newest first. */
function History(): ReactNode {
  const { profile } = useGame();
  const now = new Date();
  return (
    <div className="history" tabIndex={0} role="region" aria-label="Last runs">
      {profile.history.length === 0 ? <p>No run has ended yet. The gate keeps count of the next ones here.</p> : (
        <table>
          <thead><tr>{['Day', 'Road', 'Difficulty', 'Hero', 'End', 'Time', 'Slain', 'Best hit'].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>
            {profile.history.map((r, i) => (
              <tr key={i}>
                <td>{dayName(r.day, now)}</td><th scope="row">{nameOfRun(r)}</th><td>{TIERS[r.tier]?.name}</td><td>{CLASSES[r.classId]?.name}</td>
                <td className={r.victory || r.kind === 'waves' ? 'won' : undefined}>{outcome(r)}</td><td>{clock(r.time)}</td><td>{int(r.kills)}</td><td>{int(r.bestHit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
