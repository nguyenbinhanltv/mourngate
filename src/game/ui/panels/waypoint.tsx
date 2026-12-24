import { useMemo, useState, type ReactNode } from 'react';
import type { RunKind } from '../../api';
import { Rng } from '../../core/rng';
import { TIERS, dungeonAffixesOf, isTierUnlocked, monsterLevel, rollDungeonAffixes, type DungeonAffixId } from '../../systems/tiers';
import { STATION_NAMES } from '../loot-labels';
import { useGame } from '../use-game';
import { Glyph, Rail, Rule, type GlyphName } from './art';
import { Btn, clock, CloseBtn, CUE, Strip, int } from './ui';

const ROADS: readonly { kind: RunKind; name: string; glyph: GlyphName; line: string; text: string }[] = [
  { kind: 'campaign', name: 'The Drowned Road', glyph: 'gate', line: 'From the gate of Mourngate to the last bell', text: 'Leave the town by the lower gate and follow the sunken road, chapel by chapel, to the thing that rings beneath it.' },
  { kind: 'dungeon', name: 'Ossuary Descent', glyph: 'bones', line: 'New halls each time, with afflictions', text: 'The crypts under the town never stay in one shape. Clear the halls, open the inner gate, kill what sleeps behind it.' },
  { kind: 'bossrush', name: 'Trial of Bells', glyph: 'bell', line: 'Every great enemy, one after another', text: 'No halls and no rest: the great ones step into the ring in turn. Your time is carved into the gate.' },
  { kind: 'waves', name: 'The Long Vigil', glyph: 'hourglass', line: 'Hold the ring until you fall', text: 'Wave after wave, each stronger than the one before. The vigil ends when you do.' },
];
const AFFLICTION_GLYPH: Readonly<Record<DungeonAffixId, GlyphName>> = {
  coldFloors: 'flake', volatileDead: 'flame', huntingStorm: 'aim', thinVeil: 'bones', famine: 'heart', heavyTithe: 'hourglass', swiftDead: 'boot', ironRanks: 'shield', bloodPrice: 'blood', longShadow: 'moon', swollenRanks: 'skull', whettedBlades: 'swords',
};
const times = (v: number): string => `×${v >= 10 ? v : v.toFixed(1)}`;
const newSeed = (): number => (Math.random() * 0x7fffffff) | 0;

export function WaypointPanel({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const p = game.profile;
  const [kind, setKind] = useState<RunKind>(game.run?.kind ?? 'campaign');
  const [tier, setTier] = useState(Math.min(p.tier, p.tierUnlocked));
  const [seed, setSeed] = useState(newSeed);
  const road = ROADS.find((r) => r.kind === kind)!;
  // The run rolls its afflictions from the same seed, so the preview is a promise.
  const affixes = useMemo(() => dungeonAffixesOf(rollDungeonAffixes(new Rng(seed), tier)), [seed, tier]);
  const reward = kind === 'dungeon' ? affixes.reduce((m, a) => m * (1 + a.reward), 1) : 1;
  const def = TIERS[tier]!;
  const start = (): void => void game.startRun(kind === 'dungeon' ? { kind, tier, seed } : { kind, tier });
  return (
    <div className="veil" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <section className="dialog roads" role="dialog" aria-modal="true" aria-labelledby="roads-title">
        <Rail className="dialog-rail" />
        <Strip id="roads-title">{STATION_NAMES.waypoint}</Strip>
        <CloseBtn onClose={onClose} />
        <div className="roads-in">
          <div className="roads-list" role="radiogroup" aria-label="Destination">
            {ROADS.map((r) => (
              <button key={r.kind} type="button" role="radio" aria-checked={r.kind === kind} data-autofocus={r.kind === kind || undefined} onClick={() => { game.playUi(CUE.click); setKind(r.kind); }} onDoubleClick={start}>
                <Glyph name={r.glyph} /><span><b>{r.name}</b><small>{r.line}</small></span>
              </button>
            ))}
            {game.run && game.run.kind !== 'campaign' && <Btn glyph="door" onClick={() => game.leaveRun()}>Return to Mourngate</Btn>}
          </div>
          <div className="road">
            <h3>{road.name}</h3>
            <p>{road.text}</p>
            {kind === 'bossrush' && <p className="record">Best time <b>{p.bestBossRush > 0 ? clock(p.bestBossRush) : 'none yet'}</b></p>}
            {kind === 'waves' && <p className="record">Longest vigil <b>{p.bestWave > 0 ? `wave ${p.bestWave}` : 'none yet'}</b></p>}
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
              <div><dt>Enemy level</dt><dd>{monsterLevel(p.level, tier)}</dd></div><div><dt>Life</dt><dd>{times(def.hp)}</dd></div><div><dt>Damage</dt><dd>{times(def.damage)}</dd></div>
              <div><dt>Experience</dt><dd className="up">{times(def.xp * reward)}</dd></div><div><dt>Spoils</dt><dd className="up">{times(def.loot * reward)}</dd></div>
            </dl>
            {kind === 'dungeon' && (
              <div className="afflictions">
                <h4>Afflictions <button type="button" onClick={() => { game.playUi(CUE.click); setSeed(newSeed()); }}><Glyph name="refund" />Other halls</button></h4>
                <ul>{affixes.map((a) => <li key={a.id}><i className="affliction"><Glyph name={AFFLICTION_GLYPH[a.id]} /></i><span><b>{a.name}</b> <small className="up">+{int(a.reward * 100)}% rewards</small><br />{a.text}</span></li>)}</ul>
              </div>
            )}
          </div>
        </div>
        <footer className="actions"><Btn kind="blood" className="btn-big" onClick={start}>Set out</Btn></footer>
      </section>
    </div>
  );
}
