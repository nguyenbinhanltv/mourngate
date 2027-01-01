// A hero in his gear, in the light and through the camera of the game, dressed by the wardrobe of the game itself
// (docs/gear-on-body.md, 4.2). For the artists. What comes through, tears or opens is counted by scripts/gear-check.ts;
// here one sees what that cannot tell: bright or dark, busy or calm, and whether the piece is the one on the icon.
//
//   pnpm dev, then http://localhost:5188/dev/gear.html?class=penitent&helm=coif&armor=hauberk
//   node scripts/shot.mjs "dev/gear.html?class=penitent&helm=coif&armor=hauberk&grid=1" artifacts/coif.png --size 1400x680 --ready "window.__shown" --wait 0 --eval "window.__gear"
//
// class=penitent|rimebinder
// helm= armor=   item bases, with the shape and the dye that the game gives them. Without one, or for a base that has no
//                file yet, he wears today's look. Why a file was refused stands in the console.
// cut=1          leaves the pieces out: what remains of the body under them.
// clip=idle t=   a moment of a clip, 0..1; without t the clip runs. legs=run lt= twist= put a cast over running legs and
//                turn the hips (radians). gear-check prints addresses with all of them for the worst poses.
// yaw=20         degrees, 0 = he faces the camera, 180 = seen from behind.
// mood=crypt|snow|boss  framing=normal|elite|boss  weapon=<base>  gl=1 (WebGL 2)
// grid=1         eight directions side by side, each cut out of a 1080p picture, so the pixels are those of the game;
//                zoom=2 enlarges them, lines=720 takes them from a 1280x720 picture.
// from=/artifacts/x   reads x/<class>/gear.json and x/<class>/<base>.glb instead of /assets/gear: files that are not finished.
import { Mesh, MeshStandardNodeMaterial, PlaneGeometry, type AnimationClip, type Interpolant, type Object3D } from 'three/webgpu';
import { float, floor, fract, hash, max, positionWorld, smoothstep, texture, vec2 } from 'three/tsl';
import { bodyRange, DEFAULT_SHAPE, GEAR_BASES, GEAR_HEROES, GEAR_SLOTS, pieceTriangles, shapeOf, type GearSlotId } from '@/contracts/gear';
import { CAMERA } from '@/game/render/camera';
import { DEFAULT_WEAPON, loadCharacter, loadWeapon } from '@/game/render/character-loader';
import { loadGearFile } from '@/game/render/gear-loader';
import { HeroView } from '@/game/render/hero-view';
import { NOISE, U } from '@/game/render/uniforms';
import { createFallen } from '@/game/sim/fallen';
import { createEnemyPool, createHeroSim, type World } from '@/game/sim/world';
import { bench } from './harness';

const url = new URLSearchParams(location.search);
if (!url.has('bare')) history.replaceState(null, '', `${location.pathname}${location.search}${location.search ? '&' : '?'}bare=1`);
const { stage, query, onFrame } = await bench();
const num = (k: string, d: number): number => Number(query.get(k) ?? d);

const classId = Math.max(0, GEAR_HEROES.findIndex((h) => h === query.get('class')));
const hero = GEAR_HEROES[classId]!;
const gearDir = query.get('from') ?? 'gear';
const bases: Readonly<Record<GearSlotId, string | null>> = { helm: query.get('helm'), chest: query.get('armor') };

/* ------------------------------------------------------------------------------------------------------------ stage */

{
  // The slabs of dev/actors.ts, in the grey of the crypt or of the snow.
  const snow = query.get('mood') === 'snow';
  const m = new MeshStandardNodeMaterial();
  const p = positionWorld.xz;
  const q = vec2(p.x.add(p.y), p.x.sub(p.y)).mul(0.7071 / 0.8);
  const e = fract(q).sub(0.5).abs();
  const joint = smoothstep(float(0.465), float(0.49), max(e.x, e.y));
  const cell = floor(q);
  const tone = hash(cell.x.mul(17.3).add(cell.y.mul(131.7))).mul(0.35).add(0.8);
  const stain = texture(NOISE, p.mul(0.08)).r.add(0.5);
  m.colorNode = (snow ? float(0.46) : float(0.135)).mul(tone).mul(stain).mul(joint.mul(snow ? 0.2 : 0.75).oneMinus());
  m.roughnessNode = float(0.8);
  const ground = new Mesh(new PlaneGeometry(120, 120).rotateX(-Math.PI / 2), m);
  ground.receiveShadow = true;
  stage.layers.ground.add(ground);
  stage.lights.setStatic([{ kind: 'brazier', x: -5.5, y: 1.4, z: -3.5 }, { kind: 'torch', x: 6, y: 2.2, z: -4 }, { kind: 'brazier', x: 5, y: 1.4, z: 4.5 }]);
}

/* ------------------------------------------------------------------------------------------------------------- gear */

// The view tints by the place in this list, so both heroes are loaded.
const heroes = await Promise.all(GEAR_HEROES.map((id) => loadCharacter(id)));
const asset = heroes[classId]!;
const total = asset.meshes[0]!.geometry.index!.count / 3;
const gear = await loadGearFile(hero, asset, gearDir);
// Without its triangles a piece is only the cut that it makes.
if (gear && query.get('cut') === '1') for (const p of Object.values(gear.pieces)) {
  p.triangles = 0;
  delete p.tail;
}

/* ------------------------------------------------------------------------------------------------------------- pose */

/** Puts moments of clips on the bones. Not with a mixer: that writes only what has changed since its own last frame, and the view moves the same bones. */
class Poser {
  private readonly above = new Set<string>();
  private readonly tracks = new Map<AnimationClip, { bone: Object3D; key: 'position' | 'quaternion' | 'scale'; at: Interpolant; upper: boolean }[]>();
  constructor(private readonly root: Object3D) {
    this.root.getObjectByName('spine')?.traverse((o) => this.above.add(o.name));
  }
  clip(name: string): AnimationClip {
    const found = asset.clips.find((c) => c.clip.name === name)?.clip;
    if (!found) console.warn(`the ${hero} has no clip "${name}"; he has ${[...new Set(asset.clips.map((c) => c.clip.name))].join(' ')}`);
    return found ?? asset.clips[0]!.clip;
  }
  private half(clip: AnimationClip, upper: boolean, t: number): void {
    let list = this.tracks.get(clip);
    if (!list) this.tracks.set(clip, list = clip.tracks.flatMap((track) => {
      const dot = track.name.lastIndexOf('.');
      const name = track.name.slice(0, dot);
      const bone = this.root.getObjectByName(name);
      return bone ? [{ bone, key: track.name.slice(dot + 1) as 'position', at: (track as unknown as { createInterpolant(): Interpolant }).createInterpolant(), upper: this.above.has(name) }] : [];
    }));
    for (const k of list) if (k.upper === upper) k.bone[k.key].fromArray(k.at.evaluate(t * clip.duration) as unknown as number[]);
  }
  /** As hero-view.ts does it: own clips above and below the belt, and the hips turned against the spine. */
  set(upper: AnimationClip, t: number, lower: AnimationClip, legs: number, twist: number): void {
    this.half(upper, true, t);
    this.half(lower, false, legs);
    this.root.getObjectByName('hips')?.rotateY(twist);
    this.root.getObjectByName('spine')?.rotateY(-twist);
    this.root.updateMatrixWorld(true);
  }
}

const weapon = query.get('weapon') ?? DEFAULT_WEAPON[classId]!;
const view = new HeroView(stage.layers.actors, stage.layers.fx, {
  enemies: [], heroes, weapons: new Map([[weapon, await loadWeapon(weapon)]]), gear: GEAR_HEROES.map((_, i) => (i === classId ? gear : null)), gearDir, dispose() {},
});
view.setEquipment(weapon, bases.helm, bases.chest);
const h = createHeroSim();
h.classId = classId;
/** Only the fields that the view reads. */
const world = { tick: 0, hero: h, fallen: createFallen(), enemies: createEnemyPool(0), stats: { maxHp: 100 } } as unknown as World;
const poser = new Poser(asset.root);
const clip = poser.clip(query.get('clip') ?? 'idle');
const legs = query.has('legs') ? poser.clip(query.get('legs')!) : clip;
let clock = 0;

function show(yaw: number, dt: number): void {
  clock += dt;
  world.tick++;
  h.yaw = h.pyaw = (yaw * Math.PI) / 180;
  view.sync(world, 1, dt);
  const run = (c: AnimationClip): number => (clock / c.duration) % 1;
  const t = query.has('t') ? num('t', 0) : run(clip);
  poser.set(clip, t, legs, legs === clip ? num('lt', t) : query.has('lt') ? num('lt', 0) : run(legs), num('twist', 0));
}

show(0, 0);
await view.ready();
show(0, 0);
/** What he really wears now, by slot. */
const worn = { ...view.shown };
const range = gear ? bodyRange(gear, worn.helm, worn.chest) : { start: 0, end: total };
/** What the captions and window.__gear say about each slot. */
const notes = {} as Record<GearSlotId, string>;
for (const slot of GEAR_SLOTS) {
  const base = bases[slot];
  const shape = shapeOf(hero, slot, base);
  const piece = gear?.pieces[worn[slot]];
  const as = base && base !== shape ? ` for ${base}` : '';
  if (base && !GEAR_BASES[slot].includes(base)) notes[slot] = `there is no ${slot} "${base}"`;
  else if (shape !== worn[slot]) notes[slot] = `${shape}${as} ${!gear || piece || gear.pieces[shape] ? 'was refused, see the console' : 'has no model yet'}: today's look`;
  else if (shape === DEFAULT_SHAPE[hero][slot]) notes[slot] = `the body itself${as}`;
  else notes[slot] = piece?.triangles ? `${pieceTriangles(piece, worn[slot === 'helm' ? 'chest' : 'helm'])} triangles of ${shape}${as}` : `only the cut "${piece!.cut}"${as}`;
}

/* ---------------------------------------------------------------------------------------------------------- picture */

const framing = query.get('framing') as keyof typeof CAMERA.framing | null;
const distance = CAMERA.framing[framing ?? 'normal'] ?? 1;
stage.cam.setFraming(distance);
stage.cam.snap(0, 0);

/** The pictures from the bag: what is worn must be known by them. */
function icons(): HTMLElement {
  const box = document.createElement('div');
  box.style.cssText = 'display:flex;flex-direction:column;gap:8px;font:12px/1.35 ui-monospace,monospace;color:#cfc7b0';
  for (const slot of ['helm', 'chest'] as const) {
    const base = bases[slot] ?? worn[slot];
    const card = box.appendChild(document.createElement('div'));
    const picture = card.appendChild(new Image(256, 256));
    picture.src = `/assets/ui/items/${base}.webp`;
    picture.alt = base;
    const text = card.appendChild(document.createElement('div'));
    text.style.maxWidth = '256px';
    text.textContent = `${base}: ${notes[slot]}`;
  }
  return box;
}

const g = window as unknown as Record<string, unknown>;
const said = (): object => {
  const { drawCalls, triangles } = stage.info();
  return { hero, worn, notes, body: [range.start, range.end], frame: { drawCalls, triangles } };
};
const frame = (): Promise<number> => new Promise(requestAnimationFrame);
await stage.precompile();

if (query.get('grid') === '1') {
  // Room for a staff held up high. Metres stay the same in every framing, so the cells of a boss fight are smaller.
  const lines = num('lines', 1080);
  const size = lines / 1080 / distance;
  const cell = { width: Math.round(280 * size), height: Math.round(330 * size) };
  const zoom = num('zoom', 1);
  const sheet = document.createElement('canvas');
  sheet.width = cell.width * 4;
  sheet.height = cell.height * 2;
  sheet.style.cssText = `width:${sheet.width * zoom}px;height:${sheet.height * zoom}px;image-rendering:pixelated`;
  const page = document.createElement('div');
  page.style.cssText = 'position:absolute;inset:0;display:flex;gap:12px;align-items:flex-start;background:#0b0d0e';
  page.append(sheet, icons());
  document.body.append(page);
  const c = sheet.getContext('2d')!;
  stage.renderer.setAnimationLoop(null);
  stage.resize(Math.round((lines * 16) / 9), lines);
  stage.cam.snap(0, 0);
  const feet = { x: 0, y: 0, visible: true };
  stage.cam.worldToScreen(0, 0, 0, feet);
  const { domElement: screen } = stage.renderer;
  const density = screen.height / lines;
  for (let i = 0; i < 8; i++) {
    // The first frames of a stage still fill shadow maps and lights; later ones only turn him.
    for (let k = i ? 2 : 12; k > 0; k--) {
      await frame();
      show(i * 45, 1 / 60);
      U.hero.value.set(0, 0, 0);
      stage.render(1 / 60);
    }
    // In the same task as the drawing: afterwards the picture belongs to the browser.
    const [x, y] = [(i % 4) * cell.width, Math.floor(i / 4) * cell.height];
    c.drawImage(screen, Math.round(feet.x - cell.width / 2) * density, Math.round(feet.y - cell.height * 0.7) * density, cell.width * density, cell.height * density, x, y, cell.width, cell.height);
    c.fillStyle = '#cfc7b0';
    c.font = '11px ui-monospace,monospace';
    c.fillText(String(i * 45), x + 5, y + 13);
  }
  g.__gear = said();
  g.__shown = true;
} else {
  const corner = document.body.appendChild(icons());
  Object.assign(corner.style, { position: 'fixed', right: '12px', top: '12px' });
  let frames = 0;
  onFrame((dt) => {
    show(num('yaw', 20), dt);
    if (++frames < 12) return;
    // This runs before the frame is drawn, and its numbers are wanted.
    queueMicrotask(() => {
      g.__gear = said();
      g.__shown = true;
    });
  });
}
