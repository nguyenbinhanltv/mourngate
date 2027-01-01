import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ItemRef } from '../../api';
import { Rarity, RARITY_NAMES, type RarityT } from '../../core/ids';
import { ENEMIES } from '../../sim/tuning';
import { CRAFT, canEnshrine, canPay, canReroll, hasRelic, relicsFor, salvageYield, type CraftCost } from '../../systems/crafting';
import { AFFIXES, ANY_CLASS, baseOf, shownName } from '../../systems/item-gen';
import { EQUIP_SLOT_NAMES, type Item, type StatId } from '../../systems/items';
import { POWERS } from '../../systems/items-powers';
import { canEquip, itemAt } from '../../systems/profile';
import { affixTotal, implicitOf, itemPower } from '../../systems/stats-compute';
import { STATION_NAMES } from '../loot-labels';
import { useGame } from '../use-game';
import { AshPile, Coin, Glyph, Rule, SigilMark, type GlyphName } from './art';
import { CharacterDock } from './character';
import { ItemPicture } from './item-art';
import { ItemsProvider, Pips, affixRange, implicitLabel, statName, statValue } from './items';
import { Btn, CLASSES, cx, HeadBar, int, rarityClass, Tabs } from './ui';

type Work = 'quench' | 'reforge' | 'enshrine' | 'salvage';

/** Affixes that may take the place of one affix: the same rule as systems/item-gen rollAffix. */
export function candidates(it: Item, index: number, classId: number): StatId[] {
  const own = baseOf(it.base)?.classId ?? ANY_CLASS;
  const cls = own === ANY_CLASS ? classId : own;
  return AFFIXES.filter((d) => d.weights[it.slot] > 0 && d.notFor !== cls && !it.affixes.some((a, i) => i !== index && a.stat === d.stat)).map((d) => d.stat);
}

/** What a job costs, and the button that pays for it. `missing` says what else is still to be done first. */
function WorkFoot({ cost, missing = '', glyph, label, onWork }: { cost: CraftCost; missing?: string; glyph: GlyphName; label: string; onWork: () => void }): ReactNode {
  const { profile } = useGame();
  const parts = [
    { name: 'gold', need: cost.gold, mark: <Coin /> }, { name: 'ash', need: cost.ash, mark: <AshPile /> }, { name: 'sigils', need: cost.sigils, mark: <SigilMark /> },
  ] as const;
  const short = parts.filter((c) => profile[c.name] < c.need);
  const why = missing || (short.length > 0 ? `Not enough ${short.map((c) => c.name).join(' and ')}` : '');
  return (
    <footer className="work-foot">
      <div>
        <p className="cost">
          <span className="sr">Cost:</span>
          {parts.map((c) => c.need > 0 && <span key={c.name} className={cx(short.includes(c) && 'down')}>{c.mark}{int(c.need)}<span className="sr"> {c.name}</span></span>)}
        </p>
        <p className={cx('work-why', !missing && 'down')} id="work-why">{why}</p>
      </div>
      <Btn kind="blood" glyph={glyph} disabled={missing !== '' || !canPay(profile, cost)} aria-describedby="work-why" onClick={onWork}>{label}</Btn>
    </footer>
  );
}

function Quench({ it, at }: { it: Item; at: ItemRef }): ReactNode {
  const game = useGame();
  const done = it.upgraded >= CRAFT.maxUpgrade;
  const next: Item = { ...it, upgraded: it.upgraded + 1 };
  const line = (key: string, label: string, now: string, then: string): ReactNode => (
    <div key={key}><dt>{label}</dt><dd>{now}</dd>{!done && <><dd aria-hidden="true" className="arrow" /><dd className="up">{then}</dd></>}</div>
  );
  return (
    <>
      <p className="work-note">{done ? 'This piece has taken all the heat it can.' : 'Each quenching strengthens everything on the item.'}</p>
      <dl className="diff">
        {line('grade', 'Grade', int(itemPower(it)), int(itemPower(next)))}
        {line('implicit', implicitLabel(it.slot), int(implicitOf(it)), int(implicitOf(next)))}
        {it.affixes.map((a, i) => line(String(i), statName(a.stat), `+${statValue(a.stat, affixTotal(it, a))}`, `+${statValue(a.stat, affixTotal(next, a))}`))}
      </dl>
      {!done && <WorkFoot cost={game.upgradeCost(it)} glyph="hammer" label="Quench" onWork={() => game.upgrade(at)} />}
    </>
  );
}

function Reforge({ it, at }: { it: Item; at: ItemRef }): ReactNode {
  const game = useGame();
  const marked = it.affixes.findIndex((a) => a.rerolled);
  const [picked, setPicked] = useState(-1);
  // Once an affix was reforged, only that one can be reforged again.
  const index = marked >= 0 ? marked : picked;
  if (it.rarity === Rarity.Unique) return <p className="work-note">A unique item keeps its nature. It can be quenched, not reforged.</p>;
  if (it.affixes.length === 0) return <p className="work-note">There is nothing on this item to reforge.</p>;
  return (
    <>
      <p className="work-note">{marked >= 0 ? 'Only the affix you changed before can change again.' : 'Choose one affix. It is lost, and another takes its place.'}</p>
      <div className="affix-pick" role="radiogroup" aria-label="Affix to replace">
        {it.affixes.map((a, i) => (
          <button key={i} type="button" role="radio" aria-checked={i === index} disabled={!canReroll(it, i)} onClick={() => setPicked(i)}>
            <b>+{statValue(a.stat, affixTotal(it, a))}</b> {statName(a.stat)} <small>{affixRange(it, a.stat)}</small>
          </button>
        ))}
      </div>
      {index >= 0 && (
        <div className="may-be" tabIndex={0} role="region" aria-label="Possible results">
          <h4>It may become</h4>
          <ul>{candidates(it, index, game.profile.classId).map((s) => <li key={s}><span>{statName(s)}</span><small>{affixRange(it, s)}</small></li>)}</ul>
        </div>
      )}
      <WorkFoot cost={game.rerollCost(it)} missing={index < 0 ? 'Choose an affix first' : ''} glyph="anvil" label="Reforge" onWork={() => game.reroll(at, index)} />
    </>
  );
}

/** What the smith keeps, and what is still missing. */
function Relics(): ReactNode {
  const { profile } = useGame();
  const kept = POWERS.filter((_, i) => hasRelic(profile, i)).length;
  return (
    <div className="may-be relics" tabIndex={0} role="region" aria-label="Relics">
      <h4>{kept} of {POWERS.length} relics kept</h4>
      <ul>{POWERS.map((p, i) => {
        const have = hasRelic(profile, i);
        const only = p.from !== undefined ? `From ${ENEMIES[p.from]!.name.split(',')[0]}: ` : p.notFor === undefined ? '' : `${CLASSES.filter((c) => c.id !== p.notFor).map((c) => c.name).join(', ')}: `;
        return <li key={p.id} className={cx(!have && 'off')}><span><Glyph name="star" />{p.name}{!have && <span className="sr"> (not kept yet)</span>}</span><small>{only}{p.slots.map((s) => EQUIP_SLOT_NAMES[s]).join(', ')}</small></li>;
      })}</ul>
    </div>
  );
}

function Enshrine({ it, at }: { it: Item; at: ItemRef }): ReactNode {
  const game = useGame();
  const { profile } = game;
  const [picked, setPicked] = useState(-1);
  if (it.rarity === Rarity.Unique) return <p className="work-note">A unique item keeps its nature. It takes no relic.</p>;
  const fitting = relicsFor(it, profile.classId);
  if (fitting.length === 0) return <p className="work-note">Only rare and legendary items can hold a relic.</p>;
  const ready = canEnshrine(profile, it, picked);
  const own = POWERS[it.power];
  // A power works once, however many worn items carry it. An item in the slot of this one comes off when this one is worn.
  const wornOn = (power: number): Item | null =>
    (canEquip(profile.classId, it) && profile.equipped[profile.classId]!.find((x) => x !== null && x.slot !== it.slot && x.power === power)) || null;
  const twice = ready ? wornOn(picked) : null;
  const none = fitting.some((i) => canEnshrine(profile, it, i)) ? 'Choose a relic first' : hasRelic(profile, it.power) ? 'No other relic fits' : 'No relic that fits';
  return (
    <>
      <p className="work-note">The relic stays with the smith.</p>
      <div className="affix-pick relic-pick" role="radiogroup" aria-label="Relic to set">
        {fitting.map((i) => (
          <button key={i} type="button" role="radio" aria-checked={ready && i === picked} disabled={!canEnshrine(profile, it, i)} onClick={() => setPicked(i)}>
            <b>{POWERS[i]!.name}</b> <small>{i === it.power ? 'In this item' : !hasRelic(profile, i) ? 'Not kept yet' : wornOn(i) ? 'Already worn' : ''}</small>
          </button>
        ))}
      </div>
      {ready && (
        <div className="may-be" tabIndex={0} role="region" aria-label="What changes">
          <h4>{it.rarity === Rarity.Rare ? 'It becomes legendary and will bear' : 'It will bear'}</h4>
          <p className="power"><Glyph name="star" /><span>{POWERS[picked]!.text}</span></p>
          {own && (hasRelic(profile, it.power) ? <p>{own.name} leaves. The smith keeps its relic.</p> : <p className="down">{own.name} is lost: the smith has no relic of it.</p>)}
          {twice && <p className="down">Your {EQUIP_SLOT_NAMES[twice.slot].toLowerCase()} bears it too. It works only once.</p>}
        </div>
      )}
      <WorkFoot cost={game.enshrineCost(it)} missing={ready ? '' : none} glyph="star" label="Enshrine" onWork={() => game.enshrine(at, picked)} />
    </>
  );
}

function Break({ it, at }: { it: Item; at: ItemRef }): ReactNode {
  const game = useGame();
  const gain = salvageYield(it);
  const power = POWERS[it.power];
  if (at.where !== 'inventory') return <p className="work-note">Take it off first. The anvil breaks nothing that you wear.</p>;
  return (
    <>
      <p className="work-note">The item is gone for good. Half of the ash spent on quenching comes back.</p>
      <dl className="diff">
        <div><dt>Ash</dt><dd /><dd /><dd className="up">+{gain.ash}</dd></div>
        {gain.sigils > 0 && <div><dt>Sigils</dt><dd /><dd /><dd className="up">+{gain.sigils}</dd></div>}
      </dl>
      {power && <p className="work-note relic">{hasRelic(game.profile, it.power) ? `The relic of ${power.name} is already kept.` : <>Its power stays as a relic: <b>{power.name}</b>.</>}</p>}
      <footer className="work-foot"><p>{it.locked && <span className="down"><Glyph name="lock" /> Locked</span>}</p><Btn kind="blood" glyph="hammer" disabled={it.locked} onClick={() => game.salvage(at.index)}>Salvage</Btn></footer>
    </>
  );
}

const WORKS: readonly { id: Work; label: string; note: string }[] = [
  { id: 'quench', label: 'Quench', note: `Heat an item and quench it, up to ${CRAFT.maxUpgrade} times. Each time, all of its numbers grow. The last times cost sigils as well.` },
  { id: 'reforge', label: 'Reforge', note: 'Burn one affix out of an item and let the fire write another. Every item bears one reforged affix, as often as you like.' },
  { id: 'enshrine', label: 'Enshrine', note: 'Set the power of a broken legendary into a rare or legendary item, as often as you like.' },
  { id: 'salvage', label: 'Salvage', note: 'Break an item down to ash. Legendary and unique items also leave sigils, and their power as a relic.' },
];

function SalvageAll(): ReactNode {
  const game = useGame();
  const piles = [Rarity.Common, Rarity.Magic, Rarity.Rare, Rarity.Legendary].map((r) => {
    const upTo = game.profile.inventory.filter((it): it is Item => it !== null && !it.locked && it.rarity <= r);
    const gain = upTo.reduce((sum, it) => { const y = salvageYield(it); return { ash: sum.ash + y.ash, sigils: sum.sigils + y.sigils }; }, { ash: 0, sigils: 0 });
    const relics = upTo.reduce((mask, it) => (it.power >= 0 && !hasRelic(game.profile, it.power) ? mask | (1 << it.power) : mask), 0).toString(2).replaceAll('0', '').length;
    return { r, count: upTo.length, gain, relics };
  });
  return (
    <div className="salvage">
      <header><Glyph name="hammer" /><h3>Salvage All</h3><p>Locked and worn items are safe.</p></header>
      <ul>
        {piles.map(({ r, count, gain, relics }) => (
          <li key={r} className={rarityClass(r)}>
            <i className="gem" aria-hidden="true" />
            <span>{r === Rarity.Common ? 'All Common' : `Up to ${RARITY_NAMES[r]}`}</span><small>{count === 1 ? '1 item' : `${count} items`}{relics > 0 && <b>{relics} new {relics === 1 ? 'relic' : 'relics'}</b>}</small>
            <span className="gain"><AshPile />{gain.ash}{gain.sigils > 0 && <><SigilMark />{gain.sigils}</>}</span>
            <Btn disabled={count === 0} aria-label={`Salvage ${r === Rarity.Common ? 'all common items' : `everything up to ${RARITY_NAMES[r]}`}`} onClick={() => game.salvageAll(r satisfies RarityT)}>Salvage</Btn>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SmithPanel({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const [at, setAt] = useState<ItemRef | null>(null);
  const [work, setWork] = useState<Work>('quench');
  const task = WORKS.find((w) => w.id === work)!;
  const it = at ? itemAt(game.profile, at) : null;
  const uid = useRef(0);
  // Sorting or salvaging may move the item on the anvil: follow it by its uid, or clear the anvil.
  useEffect(() => {
    if (!at) return;
    if (it && uid.current === 0) uid.current = it.uid;
    if (it?.uid === uid.current) return;
    const index = game.profile.inventory.findIndex((x) => x?.uid === uid.current);
    if (index < 0) uid.current = 0;
    setAt(index < 0 ? null : { where: 'inventory', index });
  }, [at, it, game.version, game]);
  const lay = (ref: ItemRef): void => { uid.current = itemAt(game.profile, ref)?.uid ?? 0; setAt(ref); };
  const clear = (): void => { uid.current = 0; setAt(null); };

  return (
    <ItemsProvider mode="smith" chosen={at} onChoose={lay}>
      <section className="mg-panel dock dock-left smith" aria-label="Smith">
        <HeadBar title={STATION_NAMES.smith}>
          <Tabs label="Work" active={work} onSelect={setWork} tabs={WORKS} />
        </HeadBar>
        <div className="body">
          <div className="anvil">
            <button type="button" className={cx('anvil-slot', it && rarityClass(it.rarity))} data-drop="anvil" aria-label={it ? `${shownName(it)} on the anvil. Take it off` : 'Anvil: empty'} disabled={!it} onClick={clear}>
              {it ? <ItemPicture base={it.base} /> : <Glyph name="anvil" />}
            </button>
            {it ? <><h3 className={rarityClass(it.rarity)}>{shownName(it)}</h3><p>Grade {int(itemPower(it))}</p><Pips n={it.upgraded} /></> : <p>Click an item or drop it here.</p>}
          </div>
          <div className="work" aria-live="polite">
            <h3>{task.label}</h3><Rule />
            {!it || !at ? <><p className="work-note">{task.note}</p>{work === 'enshrine' && <Relics />}</> : work === 'quench' ? <Quench it={it} at={at} /> : work === 'reforge' ? <Reforge key={it.uid} it={it} at={at} /> : work === 'enshrine' ? <Enshrine key={it.uid} it={it} at={at} /> : <Break it={it} at={at} />}
          </div>
        </div>
        <SalvageAll />
      </section>
      <CharacterDock onClose={onClose} />
    </ItemsProvider>
  );
}
