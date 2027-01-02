import { useState, type ReactNode } from 'react';
import type { RunKind, RunOptions, RunSummary } from '../../api';
import { OWN_SERVER, page } from '../../core/portal';
import { dailyReward } from '../../systems/daily';
import { TIERS } from '../../systems/tiers';
import { formatNumber } from '../combat-text';
import { getIcon } from '../icons';
import { useGame } from '../use-game';
import { Coin, Glyph, Payment, Rule } from './art';
import { markVerdict, nameOfRun, share, shareLine, verdict } from './run-text';
import { CopyLine } from './copy-line';
import { Btn, clock, cx, int } from './ui';
import { WordPage } from './word';

const RUN_TITLES: Readonly<Record<RunKind, readonly [won: string, lost: string]>> = {
  campaign: ['The last bell is silent', 'The road is not over'], dungeon: ['The descent is cleansed', 'The descent keeps its dead'], bossrush: ['The trial is passed', 'The trial is broken off'], waves: ['The vigil is over', 'The vigil is over'],
};

/** The end of a run, and "Tell the ringer" in front of it. */
export function SummaryScreen({ run }: { run: RunSummary }): ReactNode {
  const [telling, setTelling] = useState(false);
  return <><Summary run={run} onTell={() => setTelling(true)} />{telling && <WordPage onClose={() => setTelling(false)} />}</>;
}

/** The upper half answers at a glance: how far, how hard, what ended it. The lower half is for the second look. */
function Summary({ run, onTell }: { run: RunSummary; onTell: () => void }): ReactNode {
  const game = useGame();
  const { detail } = run;
  const { bestHit, killer } = detail;
  const [won, lost] = RUN_TITLES[run.kind];
  const waves = run.kind === 'waves';
  const opened = run.unlockedTier >= 0 ? TIERS[run.unlockedTier] : undefined;
  const paid = run.daily !== null && run.victory && run.before.time === 0;
  const mark = run.victory && game.mark?.day === run.daily && game.mark?.tier === run.tier ? game.mark : null;
  const again: RunOptions = { kind: run.kind, tier: run.tier, ...(run.daily && { daily: run.daily }) };
  return (
    <div className={cx('screen summary', run.victory && 'won')} role="dialog" aria-modal="true" aria-labelledby="summary-title" aria-describedby="summary-verdict">
      <header>
        <h2 id="summary-title">{run.victory ? won : lost}</h2>
        <p>{nameOfRun(run)}, {TIERS[run.tier]?.name}</p>
      </header>
      <dl className="glance">
        <div>
          <dt>{waves ? 'Wave reached' : 'Time'}</dt>
          <dd><b>{waves ? run.wave : clock(run.time)}</b></dd>
          <dd id="summary-verdict" className={cx(run.record && 'best')}>{run.record && <Glyph name="star" />}{verdict(run)}</dd>
        </div>
        <div>
          <dt>Best hit</dt>
          <dd><b>{bestHit.amount > 0 ? int(bestHit.amount) : 'None'}</b></dd>
          <dd>{bestHit.source && <img src={getIcon(bestHit.source)} alt="" />}{bestHit.name || 'No blow of yours landed'}</dd>
        </div>
        <div className={cx(killer && 'fell')}>
          <dt>Struck down by</dt>
          <dd><b className="name">{killer ? killer.name : 'Nobody'}</b></dd>
          <dd>{killer ? killer.attack : 'You stood to the end'}</dd>
        </div>
      </dl>
      {(opened || paid || mark || run.waits > 0) && (
        <p className="unlocked">
          {paid && <span><Glyph name="star" />First win today: <Payment {...dailyReward(run.tier)} /></span>}
          {mark && <span><Glyph name="aim" />Your friend's {clock(mark.time)}: <b>{markVerdict(mark, run.time)}</b></span>}
          {opened && <span><Glyph name="skull" />New difficulty: <b>{opened.name}</b></span>}
          {run.waits > 0 && <span>Your body waits in the ring: <Payment ash={run.waits} sigils={0} /></span>}
        </p>
      )}
      <Rule />
      <div className="second">
        <Deeds damage={detail.damage} dealt={detail.dealt} />
        <dl className="facts">
          {waves && <Fact name="Time">{clock(run.time)}</Fact>}
          <Fact name="Enemies slain">{int(run.kills)}</Fact>
          <Fact name="Great ones among them">{int(detail.eliteKills)}</Fact>
          <Fact name="Life lost">{int(detail.taken)}</Fact>
          <Fact name="Potions drunk">{int(detail.potions)}</Fact>
          {detail.deaths > 0 && !waves && <Fact name="Times fallen">{int(detail.deaths)}</Fact>}
          {detail.contract && <Fact name={detail.contract.name}>{detail.contract.kept ? 'Kept' : 'Not kept'}</Fact>}
          {detail.candles > 0 && <Fact name="Candles kept">{int(detail.candles)}</Fact>}
          {detail.lights && <Fact name="Grave lights">{detail.lights.set > 0 ? `${detail.lights.set} on the water` : `${detail.lights.home} led home`}</Fact>}
          <Fact name="Items found">{int(run.items)}</Fact>
          <Fact name="Gold"><Coin />{int(run.gold)}</Fact>
        </dl>
      </div>
      <div className="actions">
        <Btn kind="blood" className="btn-big" data-autofocus onClick={() => game.leaveRun()}>Return to Mourngate</Btn>
        <Btn className="btn-big" onClick={() => void game.startRun(again)}>Once more</Btn>
        {run.daily && run.victory && (
          <CopyLine className="btn-big" line={shareLine({ day: run.daily, tier: run.tier, classId: run.classId, time: run.time, kills: run.kills, falls: detail.deaths }, page())}>Copy for a friend</CopyLine>
        )}
        {OWN_SERVER && <Btn className="btn-big" onClick={onTell}>Tell the ringer</Btn>}
      </div>
    </div>
  );
}

const Fact = ({ name, children }: { name: string; children: ReactNode }): ReactNode => <div><dt>{name}</dt><dd>{children}</dd></div>;

/** What did the work: one bar per source, the longest first. */
function Deeds({ damage, dealt }: Pick<RunSummary['detail'], 'damage' | 'dealt'>): ReactNode {
  const most = damage[0]?.amount ?? 0;
  return (
    <section className="deeds" aria-labelledby="deeds-title">
      <h3 id="deeds-title">What did the work</h3>
      {damage.length === 0 ? <p>Nothing was struck.</p> : (
        <ol>
          {damage.map((d) => (
            <li key={d.source}>
              <img src={getIcon(d.source)} alt="" />
              <span>{d.name}</span><b>{share(d.amount / dealt)}</b><small>{formatNumber(d.amount)}</small>
              <i aria-hidden="true" style={{ transform: `scaleX(${d.amount / most})` }} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
