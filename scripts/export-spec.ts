/**
 * Writes the tables of docs/blender-export-spec.md from the code that uses the files: KIT, contracts/gear.ts,
 * sim/tuning.ts, the clip names and the stand-ins the game draws while a file is missing. The text around the tables is written by hand.
 *   pnpm exec tsx scripts/export-spec.ts           rewrites the tables
 *   pnpm exec tsx scripts/export-spec.ts --check   exits 1 when a table no longer matches the code
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Box3 } from 'three';
import type { AnimEventsFile } from '@/contracts/asset-manifest.schema';
import { DEFAULT_SHAPE, GEAR_BASES, GEAR_GLOW, GEAR_HEROES, GEAR_ROOM, GEAR_SLOTS, shapeOf, type GearFile } from '@/contracts/gear';
import { KIT, type KitFile, type KitPiece, type KitPieceId } from '@/contracts/kit';
import { ANIM_NAMES, CLIP_FALLBACK, ClassId, ENEMY_ASSET, EnemyType, LOOPING, Slot } from '@/game/core/ids';
import { HERO_ASSET, loadWeapon, standInEvents, WEAPON_BASES } from '@/game/render/character-loader';
import { createKit } from '@/game/render/kit-loader';
import { SCRIPTS } from '@/game/sim/boss';
import { leapHeight } from '@/game/sim/hero';
import { ENEMIES, HERO, LEAP, SKILLS, YARD } from '@/game/sim/tuning';
import { ANY_CLASS, baseOf } from '@/game/systems/item-gen';
import {
  ASSETS_DIR, CHARACTER_BUDGET, CHARACTERS, countTriangles, describeGlb, GEAR_BUDGET, isMain, KIT_FLAMES, kitPivot, kitTriangles, measureBounds, readGlb, WEAPON_BUDGET, writeAtomic, type Budget, type Glb,
} from './asset-manifest';

const SPEC = fileURLToPath(new URL('../docs/blender-export-spec.md', import.meta.url));

/** docs/art-bible.md, sections 2 to 4: metres to the highest point, and the widest part. */
const ART: Readonly<Record<string, { height: number; wide: string }>> = {
  penitent: { height: 2.05, wide: 'shoulders 0.85' },
  rimebinder: { height: 2.05, wide: 'slim, under 0.7' },
  husk: { height: 1.55, wide: 'arms reach the knees' },
  votary: { height: 2.3, wide: 'candle rack 0.6' },
  hauler: { height: 2.6, wide: 'back 1.5' },
  oathbound: { height: 1.9, wide: 'shield 0.6 x 1.3' },
  cantor: { height: 7, wide: 'arm span 8.5' },
  wright: { height: 4.9, wide: 'maul to elbow 3.4' },
  taperling: { height: 1.05, wide: 'skirt 0.3' },
  clot: { height: 2.2, wide: 'as wide as high' },
  puppet: { height: 1.73, wide: 'beam of its frame 1.2' },
};

type Row = readonly (string | number)[];
const table = (head: Row, rows: readonly Row[]): string => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n');
const n2 = (v: number): string => String(Math.round(v * 100) / 100);
const n3 = (v: number): string => String(Math.round(v * 1000) / 1000);
const int = (v: number): string => v.toLocaleString('en-US');
const list = (v: readonly string[]): string => v.map((s) => `\`${s}\``).join(', ');

function characters(): string {
  return table(['File id', 'In the game', 'Height', 'Width', 'Sim height', 'Collider radius', 'Triangles', 'Joints', 'Materials', 'Texture'], CHARACTERS.map((id) => {
    const type = (ENEMY_ASSET as readonly string[]).indexOf(id);
    const enemy = ENEMIES[type];
    const b = CHARACTER_BUDGET[id] as Budget;
    const name = enemy?.name ?? (HERO_ASSET.indexOf(id as (typeof HERO_ASSET)[number]) === ClassId.Penitent ? 'hero, Penitent' : 'hero, Rimebinder');
    return [`\`${id}\``, name, ART[id]?.height ?? '', ART[id]?.wide ?? '', enemy?.height ?? '', enemy?.radius ?? HERO.radius, int(b.triangles), b.joints, b.materials, b.texture];
  }));
}

interface Move { use: string; windup: number; active: number; recover: number; cancelAt?: number }
/** What the sim plays through each clip; the first one sets the length. */
function movesOf(id: string): Map<number, Move[]> {
  const out = new Map<number, Move[]>();
  const add = (anim: number, m: Move): void => void out.set(anim, [...(out.get(anim) ?? []), m]);
  const enemy = ENEMIES[(ENEMY_ASSET as readonly string[]).indexOf(id)];
  for (const a of enemy?.attacks ?? []) add(a.anim, { ...a, use: a.id });
  for (const s of enemy ? [] : (SKILLS[(HERO_ASSET as readonly string[]).indexOf(id)] ?? [])) for (const step of s.steps) add(step.anim, { ...step, cancelAt: s.cancelAt, use: s.name });
  return out;
}
const PLAIN_USE: Readonly<Record<string, string>> = {
  idle: 'standing', walk: 'slow way', run: 'fast way', evade: 'evade', hit: 'flinch', stun: 'stunned, staggered', death: 'dying, stays on the ground', death2: 'second way to die', spawn: 'entering', roar: 'phase change',
};
function clipsOf(id: string): string {
  const hero = (HERO_ASSET as readonly string[]).includes(id);
  const moves = movesOf(id);
  const plan = standInEvents(id).clips;
  const type = (ENEMY_ASSET as readonly string[]).indexOf(id);
  const flinches = hero || (ENEMIES[type]?.flinch ?? 0) > 0;
  const great = SCRIPTS[type] !== undefined;
  /** It neither walks, comes nor dies. */
  const hangs = type === EnemyType.Puppet;
  const plays = (name: string): boolean => {
    if (hangs) return name === 'idle' || name === 'hit' || name === 'stun';
    if (name === 'evade') return hero;
    if (name === 'hit') return flinches;
    if (name === 'stun' || name === 'spawn') return !hero;
    if (name === 'death2') return !hero && !great;
    return name === 'roar' ? great : ['idle', 'walk', 'run', 'death'].includes(name);
  };
  const rows: Row[] = [];
  ANIM_NAMES.forEach((name, anim) => {
    const played = moves.get(anim) ?? [];
    if (played.length === 0 && !plays(name)) return;
    const clip = plan[name];
    if (!clip) return;
    const m = played[0];
    const total = m ? m.windup + m.active + m.recover : name === 'evade' ? HERO.evadeTime : hangs && name === 'hit' ? YARD.swing : clip.duration;
    const share = (t: number): string => `${n3(t)} (${n2(t * total)} s)`;
    const from = clip.events.find((e) => e.type === 'hit_start')?.t;
    const to = clip.events.find((e) => e.type === 'hit_end')?.t;
    const fallback = CLIP_FALLBACK[anim];
    rows.push([
      `\`${name}\``, [...played.map((p) => p.use), ...(plays(name) ? [PLAIN_USE[name] ?? ''] : [])].join(', '), n2(total), LOOPING.has(anim) ? 'yes' : '', from === undefined ? '' : share(from), to === undefined ? '' : share(to),
      m?.cancelAt === undefined ? '' : share((m.windup + m.active + m.recover * m.cancelAt) / total), clip.stride === undefined ? '' : n2(clip.stride), fallback === undefined ? 'must exist' : `\`${ANIM_NAMES[fallback]}\``,
    ]);
  });
  return `### \`${id}\`\n\n${table(['Clip', 'Plays for', 'Length, s', 'Loop', 'hit_start', 'hit_end', 'cancel_window from', 'Stride, m', 'If left out'], rows)}`;
}

/** Requiem's way through the air, for the clip `ultimate` of the Penitent. */
function leap(): string {
  const { windup, active, recover } = SKILLS[ClassId.Penitent]![Slot.Ultimate]!.steps[0]!;
  const total = windup + active + recover;
  const row = (moment: string, t: number, body: string): Row => [moment, String(Math.round(t * 1000)), n3(t / total), n2(leapHeight(t)), body];
  return table(['Moment', 'ms', 't', 'Lifted by, m', 'Body'], [
    row('key press', 0, 'first pose, close to `idle`: sinks into a crouch'),
    row('lift-off', LEAP.liftOff, 'feet leave the ground, legs long, blade drawn back'),
    row('top of the rise', LEAP.top, 'knees drawn up, blade over the head'),
    row('dive', LEAP.dive, 'holds the pose above until here, then the blade leads the way down'),
    row('impact, `hit_start`', windup, 'both feet and the blade on the ground, deepest crouch'),
    row('`hit_end`', windup + active, 'crouch held'),
    row('control back, end', total, 'standing, ready for `idle` and `run`'),
  ]);
}

async function weapons(): Promise<string> {
  const rows: Row[] = [];
  for (const base of WEAPON_BASES) {
    // Outside a browser there is nothing to fetch, so this is the stand-in.
    const w = await loadWeapon(base);
    const { min, max } = new Box3().setFromObject(w.root);
    const item = baseOf(base);
    const user = item?.classId === ClassId.Penitent ? 'Penitent' : item?.classId === ClassId.Rimebinder ? 'Rimebinder' : item?.classId === ANY_CLASS ? 'both' : '';
    rows.push([`\`${base}\``, item?.name ?? '', user, `${n2(max.x - min.x)} x ${n2(max.y - min.y)} x ${n2(max.z - min.z)}`, `${n2(min.y)} to ${n2(max.y)}`, `${n2(w.bladeFrom)} / ${n2(w.bladeTo)}`]);
  }
  return `Budget for each: ${int(WEAPON_BUDGET.triangles)} triangles, ${WEAPON_BUDGET.materials} material, textures up to ${WEAPON_BUDGET.texture} px.\n\n`
    + table(['Base', 'Item', 'Class', 'Size x, y, z', 'Reaches along y', 'Socket_Weapon_Base / _Tip at y'], rows);
}

/** Which files the wardrobe looks for, and how large a piece may be. */
function gear(): string {
  const rows = GEAR_HEROES.flatMap((hero) => GEAR_SLOTS.flatMap((slot) => {
    const shapes = GEAR_BASES[slot].filter((base) => shapeOf(hero, slot, base) === base);
    return shapes.map((shape): Row => {
      const others = GEAR_BASES[slot].filter((base) => base !== shape && shapeOf(hero, slot, base) === shape);
      return [`\`${hero}\``, slot, `\`${shape}\``, baseOf(shape)?.name ?? '', DEFAULT_SHAPE[hero][slot] === shape ? 'his body as it is' : `\`gear/${hero}/${shape}.glb\``, list(others)];
    });
  }));
  const limits = GEAR_SLOTS.map((slot): Row => {
    const { vertices, picture } = GEAR_ROOM[slot];
    return [slot, int(GEAR_BUDGET[slot].triangles), int(GEAR_ROOM[slot].triangles), int(vertices), picture, GEAR_GLOW];
  });
  return `${table(['Slot', 'Triangles, budget', 'Triangles, room', 'Vertices, room', 'Colour, ORM, normal, px', 'Emissive, px'], limits)}\n\n`
    + table(['Hero', 'Slot', 'Shape', 'Item', 'Drawn from', 'Also worn, in its own dye, by'], rows);
}

const PIVOT = { top: 'top surface', apex: 'tip of the wedge, front +Z', centre: 'middle, turns there', base: 'base centre' } as const;
function kit(file: KitFile): string {
  const standIns = createKit(new Map());
  const rows = (Object.entries(KIT) as [KitPieceId, KitPiece][]).filter(([, p]) => p.file === file).map(([id, p]): Row => {
    const solid = p.solid === 0 ? '' : 'r' in p.solid ? `radius ${p.solid.r}` : `${n2(p.solid.hx * 2)} x ${n2(p.solid.hz * 2)}`;
    return [`\`${id}\``, p.size.join(' x '), PIVOT[kitPivot(id)], solid, p.occluder ? 'yes' : '', (KIT_FLAMES as readonly string[]).includes(id) ? standIns.get(id).flames.length / 3 : '', int(kitTriangles(p))];
  });
  standIns.dispose();
  return table(['Node', 'Width x depth x height', 'Pivot', 'Solid', 'Fades', 'Flames', 'Triangles'], rows);
}

/** What lies in public/assets now, beside what the contract asks for. */
function state(): string {
  const load = (path: string): Glb | null => { const f = join(ASSETS_DIR, path); return existsSync(f) ? readGlb(readFileSync(f)) : null; };
  const shape = (glb: Glb, node?: number): string => {
    const box = measureBounds(glb, node);
    return box ? `${n2(box.max.x - box.min.x)} x ${n2(box.max.z - box.min.z)} x ${n2(box.max.y - box.min.y)}` : 'empty';
  };
  const rows: Row[] = [];
  for (const id of CHARACTERS) {
    const glb = load(`characters/${id}/${id}.glb`);
    if (!glb) { rows.push([`\`${id}\``, 'stand-in', '', '', '']); continue; }
    const info = describeGlb(glb);
    const file = join(ASSETS_DIR, `characters/${id}/anim-events.json`);
    const events = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as AnimEventsFile) : null;
    const strike = (name: string): string => { const t = events?.clips[name]?.events.find((e) => e.type === 'hit_start')?.t; return t === undefined ? '' : ` strike ${n2(t)}`; };
    rows.push([`\`${id}\``, shape(glb), int(info.triangles), info.joints, info.clips.map((c) => `${c.name} ${n2(c.duration)} s${strike(c.name)}`).join(', ')]);
  }
  for (const base of WEAPON_BASES) {
    const glb = load(`characters/weapon-${base}/weapon-${base}.glb`) ?? load(`characters/weapon-${base}.glb`);
    rows.push([`\`weapon-${base}\``, glb ? shape(glb) : 'stand-in', glb ? int(countTriangles(glb.json)) : '', '', '']);
  }
  for (const hero of GEAR_HEROES) {
    const file = join(ASSETS_DIR, `gear/${hero}/gear.json`);
    const pieces = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as GearFile).pieces : {};
    for (const slot of GEAR_SLOTS) for (const base of GEAR_BASES[slot]) {
      if (shapeOf(hero, slot, base) !== base || DEFAULT_SHAPE[hero][slot] === base) continue;
      const piece = pieces[base];
      const glb = piece?.triangles ? load(`gear/${hero}/${base}.glb`) : null;
      const cut = piece ? `his body is cut at \`${piece.cut}\`${piece.tail ? `; the last ${int(piece.tail.triangles)} only over ${list(piece.tail.with)}` : ''}` : '';
      rows.push([`\`gear/${hero}/${base}\``, glb ? shape(glb) : piece && !piece.triangles ? 'only a cut' : 'his body as it is', glb ? int(countTriangles(glb.json)) : '', glb ? describeGlb(glb).joints : '', cut]);
    }
  }
  for (const file of ['arch', 'props', 'vault'] as const) {
    const glb = load(`env/${file}.glb`);
    const ids = (Object.keys(KIT) as KitPieceId[]).filter((id) => KIT[id].file === file);
    const have = glb ? ids.filter((id) => glb.json.nodes?.some((n) => n.name === id)) : [];
    rows.push([`\`env/${file}\``, glb ? `${have.length} of ${ids.length} pieces` : 'stand-ins', glb ? int(countTriangles(glb.json)) : '', '', glb && have.length < ids.length ? `missing: ${list(ids.filter((id) => !have.includes(id)))}` : '']);
  }
  return table(['File', 'Width x depth x height', 'Triangles', 'Joints', 'Clips, cuts'], rows);
}

/** Section name -> table. `state` changes with every new file, so --check leaves it out. */
export async function buildTables(): Promise<Record<'characters' | 'clips' | 'leap' | 'gear' | 'weapons' | 'kit-arch' | 'kit-props' | 'kit-vault' | 'state', string>> {
  return { characters: characters(), clips: CHARACTERS.map(clipsOf).join('\n\n'), leap: leap(), gear: gear(), weapons: await weapons(), 'kit-arch': kit('arch'), 'kit-props': kit('props'), 'kit-vault': kit('vault'), state: state() };
}
export function fillTables(text: string, tables: Readonly<Record<string, string>>): string {
  let out = text;
  for (const [name, body] of Object.entries(tables)) {
    const [open, close] = [`<!-- table:${name} -->`, `<!-- /table:${name} -->`];
    const [from, to] = [out.indexOf(open), out.indexOf(close)];
    if (from < 0 || to < from) throw new Error(`blender-export-spec.md has no place for the table "${name}"`);
    out = `${out.slice(0, from + open.length)}\n${body}\n${out.slice(to)}`;
  }
  return out;
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.some((a) => a !== '--check')) {
    console.error('usage: pnpm exec tsx scripts/export-spec.ts [--check]');
    process.exit(2);
  }
  const text = readFileSync(SPEC, 'utf8');
  const { state: now, ...fixed } = await buildTables();
  if (args.includes('--check')) {
    const same = fillTables(text, fixed) === text;
    console.log(same ? 'docs/blender-export-spec.md matches the code' : 'docs/blender-export-spec.md is behind the code: run scripts/export-spec.ts');
    process.exit(same ? 0 : 1);
  }
  writeAtomic(SPEC, fillTables(text, { ...fixed, state: now }));
  console.log('docs/blender-export-spec.md written');
}
