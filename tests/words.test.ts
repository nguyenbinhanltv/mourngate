import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAst } from 'vite';
import { describe, expect, it } from 'vitest';
import { AFFIX_NAMES, ClassId, Rarity, RARITY_NAMES } from '@/game/core/ids';
import { Rng } from '@/game/core/rng';
import { ENEMIES, SKILLS } from '@/game/sim/tuning';
import { generateDungeon } from '@/game/systems/dungeon-gen';
import { AFFIXES, BASES, generateItem, shownName, statText, UNIQUES } from '@/game/systems/item-gen';
import type { Item } from '@/game/systems/items';
import { SETS } from '@/game/systems/item-sets';
import { POWERS } from '@/game/systems/items-powers';
import { PARAGON_BOARDS, paragonText } from '@/game/systems/paragon';
import { SKILL_TREES, skillText } from '@/game/systems/skill-tree';
import { DUNGEON_AFFIXES, TIERS } from '@/game/systems/tiers';
import { RESOURCE_NAMES } from '@/game/ui/globes';
import { STATION_NAMES } from '@/game/ui/loot-labels';

const ROOT = join(import.meta.dirname, '..');
const CLASSES = [ClassId.Penitent, ClassId.Rimebinder];

/**
 * Words that players know as names from other games. Ids, enum names and saves may keep them; nothing a player reads,
 * hears from a screen reader or finds in a tooltip may.
 */
const GONE: readonly RegExp[] = [
  /\bwallers?\b/i, /\bvulnerab/i, /\boverpower/i, /\btemper(s|ed|ings?)?\b/i, /\bitem power\b/i, /\bice armou?r\b/i, /\bpermafrost\b/i, /\bsanctuary\b/i,
  /\bhallowed ground\b/i, /\bhoarfrost\b/i, /\bwaystones?\b/i, /\bheartstones?\b/i, /\bglyph of\b/i, /\bvolatile dead\b/i, /\bof the leech\b|^the leech$/i, /\bskill assignment\b/i, /\bbone spear\b/i,
];
const banned = (texts: Iterable<string>): string[] => [...new Set(texts)].filter((t) => GONE.some((word) => word.test(t)));

// ---------------------------------------------------------------- texts in the source

/** What only the code reads: an id, a key, a class of the style sheet. */
const isId = (text: string): boolean => /^[a-z][A-Za-z0-9]*$/.test(text);

/** Every string, template and piece of JSX text. What stands on both sides of a number is one text: `{n} Level`. */
function stringsOf(code: string, tsx: boolean): string[] {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (typeof node !== 'object' || node === null) return;
    const n = node as { type?: string; value?: unknown; quasis?: { value: { cooked: string } }[] };
    if (n.type === 'ImportDeclaration') return;
    if ((n.type === 'Literal' || n.type === 'JSXText') && typeof n.value === 'string') out.push(n.value.replace(/\s+/g, ' ').trim());
    if (n.type === 'TemplateLiteral') out.push(n.quasis!.map((q) => q.value.cooked).join('*'));
    for (const child of Object.values(node)) walk(child);
  };
  walk(parseAst(code, { lang: tsx ? 'tsx' : 'ts' }));
  return out;
}

interface Source {
  file: string;
  texts: string[];
}
const sources = (dir: string, keep: (text: string) => boolean): Source[] =>
  readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .map((f) => ({ file: join(dir, f), texts: stringsOf(readFileSync(join(ROOT, dir, f), 'utf8'), f.endsWith('x')).filter(keep) }));

// ---------------------------------------------------------------- texts out of the tables

const ROLLS = 400;
const drops = (): Item[] =>
  CLASSES.flatMap((classId) => Object.values(Rarity).flatMap((rarity) => Array.from({ length: ROLLS }, (_, i) => generateItem(new Rng(i * 7919 + rarity), 1 + (i % 60), rarity, undefined, i, classId))));
const names = {
  skills: CLASSES.flatMap((c) => SKILLS[c]!.map((s) => s.name)),
  nodes: CLASSES.flatMap((c) => SKILL_TREES[c]!.filter((n) => n.kind !== 'hub').map((n) => n.name)),
  verses: CLASSES.flatMap((c) => PARAGON_BOARDS[c]!.map((cell) => cell.name).filter(Boolean)),
  tiers: TIERS.map((t) => t.name),
  afflictions: DUNGEON_AFFIXES.map((a) => a.name),
  traits: Object.values(AFFIX_NAMES),
  powers: POWERS.flatMap((p) => [p.name, p.title]),
  sets: SETS.map((s) => s.name),
  items: [...BASES, ...UNIQUES].map((b) => b.name),
  enemies: Object.values(ENEMIES).flatMap((e) => [e.name, ...e.attacks.map((a) => a.name)]),
  places: [...Object.values(STATION_NAMES), ...Array.from({ length: 40 }, (_, i) => generateDungeon(i, i % TIERS.length)).flatMap((l) => [l.name, ...l.zones.map((z) => z.name)])],
} as const;
const tableTexts = (): string[] => [
  ...Object.values(names).flat(), ...Object.values(RARITY_NAMES), ...Object.values(RESOURCE_NAMES),
  ...AFFIXES.map((a) => statText(a.stat, 1)), ...UNIQUES.map((u) => u.lore), ...POWERS.map((p) => p.text), ...SETS.flatMap((s) => CLASSES.map((c) => s.text(c))), ...TIERS.map((t) => t.text), ...DUNGEON_AFFIXES.map((a) => a.text),
  ...CLASSES.flatMap((c) => [...SKILL_TREES[c]!.map((n) => skillText(n, 1, 30)), ...PARAGON_BOARDS[c]!.flatMap((cell) => paragonText(cell, 30))]),
  ...drops().map((it) => it.name),
];

describe('the words of the game are its own', () => {
  it('in every table, and in the name of every item that can drop', () => {
    const texts = tableTexts();
    expect(new Set(texts).size).toBeGreaterThan(1000);
    expect(banned(texts)).toEqual([]);
  });

  it('in every text of the panels, down to labels for screen readers', () => {
    const panels = sources('src/game/ui/panels', () => true);
    expect(panels.flatMap((p) => p.texts)).toEqual(expect.arrayContaining(['Skill Keys', 'What you would lose', 'Average grade of what you wear', 'Choose an affix first']));
    for (const { file, texts } of panels) expect(banned(texts), file).toEqual([]);
  });

  it('everywhere else in the source, where a single small word is an id', () => {
    const rest = [...sources('src', (t) => !isId(t)), ...['index.html', 'public/privacy.md'].map((file) => ({ file, texts: [readFileSync(join(ROOT, file), 'utf8')] }))];
    expect(rest.length).toBeGreaterThan(80);
    for (const { file, texts } of rest) expect(banned(texts), file).toEqual([]);
  });

  it('and the search finds an old word wherever it could hide', () => {
    const panel = `
      const NOTE = 'Vulnerable enemies take more.';
      export const A = ({ n }: { n: number }) => <p title="Average item power" aria-label={\`\${n} item power\`}>{n} Item
        Power{n > 0 && <b className="tempered">Tempered</b>}</p>;`;
    expect(banned(stringsOf(panel, true))).toEqual(['Vulnerable enemies take more.', 'Average item power', '* item power', 'Item Power', 'tempered', 'Tempered']);
    expect(banned(['Rusted Hauberk of the Leech', 'Waller', 'overpowers a bleeding enemy', 'Ice Armour', 'Volatile Dead'])).toHaveLength(5);
    // Ordinary English next to them stays free.
    expect(banned(['the temperature of the invulnerable', 'power of an item', 'Volatile', 'Frost Mantle'])).toEqual([]);
  });
});

describe('a name stands for one thing', () => {
  it('no skill shares its name with a tier, a node, a verse, an enemy or a part of an item name', () => {
    const { skills, ...others } = names;
    const rare = new Set(drops().filter((it) => it.rarity === Rarity.Rare).flatMap((it) => it.name.split(' ')));
    for (const [kind, list] of Object.entries({ ...others, rare: [...rare] })) expect(list.filter((n) => skills.includes(n)), kind).toEqual([]);
  });

  it('no two nodes of a tree and no two rare verses of a board are called the same', () => {
    for (const c of CLASSES) {
      const tree = SKILL_TREES[c]!.map((n) => n.name);
      expect(new Set(tree).size).toBe(tree.length);
      const board = PARAGON_BOARDS[c]!.filter((cell) => cell.bonuses.length > 1 && cell.row > 0 && cell.col > 0 && cell.col < 14).map((cell) => cell.name);
      expect(new Set(board).size).toBe(board.length);
    }
  });
});

describe('items out of an old save', () => {
  it('show the words of today and keep a name that was rolled', () => {
    for (const it of drops()) {
      expect(shownName(it), it.name).toBe(it.name);
      const old = { ...it, name: 'Vulnerable Hoarfrost Ring of the Leech' };
      if (it.rarity === Rarity.Rare) expect(shownName(old)).toBe(old.name);
      else expect(shownName(old)).toBe(it.name);
    }
  });
});
