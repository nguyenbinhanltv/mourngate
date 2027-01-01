import { useState, type ReactNode } from 'react';
import type { ItemRef } from '../../api';
import { DamageType } from '../../core/ids';
import { SETS, nearestSet, setOf } from '../../systems/item-sets';
import { INVENTORY_SIZE, EquipSlot, type Item } from '../../systems/items';
import { baseOf } from '../../systems/item-gen';
import { freeParagonPoints } from '../../systems/paragon';
import { freeSkillPoints } from '../../systems/skill-tree';
import type { HeroStats } from '../../systems/stats';
import { attackScore, itemPower, toughnessScore } from '../../systems/stats-compute';
import { useGame } from '../use-game';
import { AshPile, Coin, Glyph, Rule, SigilMark } from './art';
import { Effigy } from './item-art';
import { ItemCell, ItemGrid, ItemsProvider } from './items';
import { Btn, CLASSES, CloseBtn, CUE, cx, HeadBar, int, pct } from './ui';

export const Purse = (): ReactNode => {
  const { gold, ash, sigils } = useGame().profile;
  return (
    <dl className="purse">
      <div title="Gold"><dt><Coin /><span className="sr">Gold</span></dt><dd>{int(gold)}</dd></div>
      <div title="Ash: from salvage, for the anvil"><dt><AshPile /><span className="sr">Ash</span></dt><dd>{int(ash)}</dd></div>
      <div title="Sigils: from legendary items, for relics and the last quenchings"><dt><SigilMark /><span className="sr">Sigils</span></dt><dd>{int(sigils)}</dd></div>
    </dl>
  );
};

type Line = readonly [label: string, value: string];
const TYPE_LINES: readonly (readonly [string, number])[] = [
  ['Physical Damage', DamageType.Physical], ['Holy Damage', DamageType.Holy], ['Fire Damage', DamageType.Fire], ['Frost Damage', DamageType.Frost], ['Shadow Damage', DamageType.Shadow], ['Bleed Damage', DamageType.Bleed],
];
function sheet(s: HeroStats, resource: string): readonly (readonly [string, readonly Line[]])[] {
  const one = (v: number): string => String(Math.round(v * 10) / 10);
  return [
    ['Offence', [
      ['Damage per Hit', `${int(s.damageMin)} – ${int(s.damageMax)}`], ['Attack Speed', one(s.attackSpeed * 100) + '%'], ['Critical Chance', pct(s.critChance)], ['Critical Damage', `+${pct(s.critDamage)}`],
      ['Damage to Exposed', `+${pct(s.vulnerableDamage)}`], ['Full-Force Damage', `+${pct(s.overpowerDamage)}`],
      ...TYPE_LINES.filter(([, t]) => s.typeDamage[t]! > 0).map(([name, t]): Line => [name, `+${pct(s.typeDamage[t]!)}`]),
      ['Area Size', pct(s.areaSize, 0)], ['Stagger Power', pct(s.staggerPower, 0)],
    ]],
    ['Defence', [
      ['Maximum Life', int(s.maxHp)], ['Life per Second', one(s.hpRegen)], ['Life per Hit', one(s.lifeOnHit)], ['Life per Kill', one(s.lifeOnKill)],
      ['Armour', `${int(s.armor)}  (−${pct(s.damageReduction, 0)})`], ['Resistance', `−${pct(s.resist, 0)}`], ['Barrier Strength', pct(s.barrierPower, 0)], ['Thorns', int(s.thorns)],
    ]],
    ['Utility', [
      [`Maximum ${resource}`, int(s.maxResource)], [`${resource} Generation`, pct(s.resourceGain, 0)], ['Cooldown Reduction', pct(s.cooldownReduction)], ['Movement Speed', pct(s.moveSpeed, 0)],
      ['Evade', `${s.evadeCharges} × ${one(s.evadeCooldown)} s`], ['Potions', int(s.potionMax)], ['Magic Find', `+${pct(s.magicFind, 0)}`], ['Gold Find', `+${pct(s.goldFind, 0)}`],
    ]],
  ];
}

const worn = (index: Extract<ItemRef, { where: 'equipped' }>['index']): ItemRef => ({ where: 'equipped', index });

/** Under the hero: the set he wears, or the piece that is missing. */
function SetLine({ classId, gear, whole }: { classId: number; gear: readonly (Item | null)[]; whole: number }): ReactNode {
  const id = nearestSet(gear);
  if (id < 0) return null;
  const set = SETS[id]!;
  const missing = set.pieces.find((base) => !gear.some((it) => it !== null && it.base === base && setOf(it) === id));
  return <p className={cx('doll-set', id === whole && 'whole')}><b>{set.name}</b><span>{missing ? `${baseOf(missing)!.name} is missing` : set.text(classId)}</span></p>;
}

/** The dock without its item state, so that smith and stash can stand next to it. */
export function CharacterDock({ onClose }: { onClose: () => void }): ReactNode {
  const game = useGame();
  const [details, setDetails] = useState(false);
  const p = game.profile;
  const s = game.stats;
  const cls = CLASSES[p.classId]!;
  const free = p.inventory.filter((it) => it === null).length;
  const gear = p.equipped[p.classId]!;
  const wornCount = gear.filter(Boolean).length;
  const power = wornCount ? Math.round(gear.reduce((sum, it) => sum + (it ? itemPower(it) : 0), 0) / wornCount) : 0;
  return (
    <section className="mg-panel dock dock-right character" aria-labelledby="character-title">
      <HeadBar title="Character" action="character" active="character" badges={{ skills: freeSkillPoints(p) > 0, paragon: freeParagonPoints(p) > 0 }} />
      <CloseBtn onClose={onClose} />
      <div className="body">
        <div className="lvl" title={`Level ${p.level}`}><b>{p.level}</b><span className="sr">Level</span></div>
        <div className="stats">
          <div className="nameplate"><h3 id="character-title">{p.name}</h3><Rule /><p>{cls.name}</p></div>
          <div className="vows" role="radiogroup" aria-label="Class">
            {CLASSES.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={c.id === p.classId} aria-label={c.name} title={c.name} onClick={() => { if (c.id === p.classId) return; game.playUi(CUE.select); game.selectClass(c.id); }}>
                <Glyph name={c.id === 0 ? 'flame' : 'flake'} />
              </button>
            ))}
          </div>
          <Btn className="btn-wide" aria-expanded={details} onClick={() => setDetails(!details)}>{details ? 'Equipment' : 'All Statistics'}</Btn>
          <dl className="scores">
            <div><Glyph name="swords" /><dt>Attack</dt><dd>{int(attackScore(s, p.classId))}</dd></div>
            <div><Glyph name="shield" /><dt>Toughness</dt><dd>{int(toughnessScore(s))}</dd></div>
          </dl>
          <dl className="lines">
            <div><dt>Life</dt><dd>{int(s.maxHp)}</dd></div>
            <div><dt>Armour</dt><dd>{int(s.armor)}</dd></div>
            <div title="Less damage from every element"><dt>Resistance</dt><dd>{pct(s.resist, 0)}</dd></div>
            <div title="Critical strike chance"><dt>Critical</dt><dd>{pct(s.critChance)}</dd></div>
          </dl>
        </div>
        <div className="doll" hidden={details}>
          <Effigy classId={p.classId} helm={gear[EquipSlot.Helm]?.base} chest={gear[EquipSlot.Armor]?.base} />
          <div className="worn worn-helm"><ItemCell at={worn(EquipSlot.Helm)} /></div>
          <div className="worn worn-armor"><ItemCell at={worn(EquipSlot.Armor)} /></div>
          <div className="worn worn-amulet"><ItemCell at={worn(EquipSlot.Amulet)} /></div>
          <div className="worn worn-ring"><ItemCell at={worn(EquipSlot.Ring)} /></div>
          <div className="worn worn-weapon"><ItemCell at={worn(EquipSlot.Weapon)} /></div>
          <SetLine classId={p.classId} gear={gear} whole={s.set} />
          <p className="gearscore" title="Average grade of what you wear"><b>{int(power)}</b><span>Grade</span></p>
        </div>
        {details && (
          <div className="sheet" tabIndex={0} role="region" aria-label="All statistics">
            {sheet(s, cls.resource).map(([title, lines]) => (
              <section key={title}><h4>{title}</h4><dl>{lines.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>
            ))}
          </div>
        )}
      </div>
      <div className="bag" data-drop="bag">
        <header>
          <button type="button" className="round" aria-label="Sort" title="Sort" onClick={() => game.sort()}><Glyph name="sort" /></button>
          <h3>Equipment</h3>
          <p className={free === 0 ? 'down' : undefined}>{INVENTORY_SIZE - free} / {INVENTORY_SIZE}</p>
        </header>
        <ItemGrid where="inventory" count={INVENTORY_SIZE} columns={11} label="Inventory" />
      </div>
      <Purse />
    </section>
  );
}

export function CharacterPanel({ onClose }: { onClose: () => void }): ReactNode {
  return <ItemsProvider mode="character"><CharacterDock onClose={onClose} /></ItemsProvider>;
}
