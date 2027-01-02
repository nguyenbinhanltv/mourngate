// Effects bench. Pages:
//   ?                          grid of all effects in a loop (click = replay)
//   ?vfx=<id>[&p=0.4]          one effect, looping, or frozen at a progress
//   ?film=<id>,<id>[&marks=-3,1,3,6]  contact sheet: one row per effect, frames relative to the impact at 60 fps
//   ?live=1|shots|crowd        missiles, burning, stunned, warded and frozen bodies, shells
//   ?tele=<t>                  all telegraphs, frozen t seconds after they appear; &film=1 for a sheet over time
//   ?web=<n>&sheet=<t>,<t>     the web of Wystan with n nails, seconds after the first one is thrown; &held=1 = he stands in it, &slack=<k> = cord k stays slack
//   ?load=1                    worst case of the budget, prints timings in window.__load
//   ?mem=1                     create, warm up, dispose, twice; window.__mem
// Common: &mood=snow|crypt|boss &gl=1 &floor=snow|stone|wet &dist=1.5 (camera further away) &crop=640x480 (film) &warn=clear (colours of the warnings) &blood=0 (ash and wax)
//   &r= &variant= &power= override the pose, &still=1 takes the line out of it. window.__shown turns true when the picture is final.
import { GPUTimer, Mesh, MeshStandardNodeMaterial, type CapsuleGeometry } from 'three/webgpu';
import { mix, positionWorld, smoothstep, float, texture } from 'three/tsl';
import type { VfxParams } from '@/contracts/vfx-preset';
import { Ev, EventQueue } from '@/game/core/events';
import { DamageType, EnemyType, HazardKind, HazardShape, Life, ProjectileKind, Rarity, Slot, Status, Tier } from '@/game/core/ids';
import type { GameSettings } from '@/game/api';
import { NOISE, U } from '@/game/render/uniforms';
import { createTelegraphs } from '@/game/render/telegraphs';
import type { LevelDef } from '@/contracts/level';
import { createBells } from '@/game/sim/bells';
import { createBossFight, Web } from '@/game/sim/boss';
import { cordCount } from '@/game/sim/bosses/wright';
import { createContract } from '@/game/sim/contracts';
import { createFallen } from '@/game/sim/fallen';
import { ENEMIES, WRIGHT_AI } from '@/game/sim/tuning';
import { createEnemyPool, createHazardPool, createHeroSim, createLootPool, createProjectilePool, type World } from '@/game/sim/world';
import { PRESETS } from '@/game/vfx/presets';
import { liveResources, rgb, rng } from '@/game/vfx/shared';
import { createVfx } from '@/game/vfx/system';
import { bench } from './harness';

const DT = 1 / 60;
const g = window as unknown as Record<string, unknown>;
const { stage, query, hero, onFrame } = await bench();
const num = (k: string, d: number): number => (query.has(k) ? Number(query.get(k)) : d);

// ---------------------------------------------------------------- set
const FLOORS: Readonly<Record<string, readonly [number, number, number, number]>> = { snow: [0x9b9d9a, 0x5a5f5c, 0.95, 0.9], stone: [0x4d4b43, 0x24231f, 0.9, 0.75], wet: [0x3e4440, 0x1c201e, 0.75, 0.16] };
const [light, dark, dry, wet] = FLOORS[query.get('floor') ?? { snow: 'snow', crypt: 'stone', boss: 'wet' }[query.get('mood') ?? 'crypt']!]!;
const floorMaterial = new MeshStandardNodeMaterial();
const patch = texture(NOISE, positionWorld.xz.mul(0.09)).r;
const speck = texture(NOISE, positionWorld.xz.mul(0.61)).b;
floorMaterial.colorNode = mix(rgb(dark), rgb(light), smoothstep(float(0.25), float(0.75), patch.mul(0.7).add(speck.mul(0.3))));
floorMaterial.roughnessNode = mix(float(wet), float(dry), smoothstep(float(0.4), float(0.6), patch));
const ground = stage.layers.ground.children[0] as Mesh | undefined;
if (ground) ground.material = floorMaterial;
stage.layers.props.visible = query.has('blocks');
const heroMesh = stage.layers.actors.children[0] as Mesh<CapsuleGeometry> | undefined;

const dist = num('dist', 1);
const follow = stage.cam.update.bind(stage.cam);
stage.cam.update = (x, z, vx, vz, dt) => {
  follow(x, z, vx, vz, dt);
  if (dist === 1) return;
  const c = stage.cam.camera;
  c.position.sub(U.hero.value).multiplyScalar(dist).add(U.hero.value);
  c.updateMatrixWorld();
};

const NOWHERE = {} as LevelDef;
const world = {
  events: new EventQueue(), tick: 0, time: 0, hitstop: 0, hero: createHeroSim(),
  enemies: createEnemyPool(), projectiles: createProjectilePool(), hazards: createHazardPool(), loot: createLootPool(),
  boss: -1, director: { boss: createBossFight(), mode: 'dungeon' },
  // No bells, no contract, nobody fallen.
  level: NOWHERE, bells: createBells(NOWHERE), contract: createContract(NOWHERE), fallen: createFallen(),
} as unknown as World;
world.hero.hp = 100;

const vfx = createVfx(stage);
vfx.setBlood(query.get('blood') !== '0');
const telegraphs = createTelegraphs(stage);
telegraphs.setColours((query.get('warn') as GameSettings['warnings'] | null) ?? 'ember');

/** How each effect stands in front of the camera. Default: at the origin, radius 2.4, towards the lower right. */
const POSE: Readonly<Record<string, Partial<VfxParams>>> = {
  penance: { radius: 2.7 }, cindercleave: { radius: 6.2 }, gallowschains: { radius: 3.8 }, reliquaryward: { radius: 3.4 }, wardshell: { radius: 1.2 }, liftoff: { radius: 2.1 }, requiem: { radius: 8.5 }, changeofvow: { radius: 2.6 },
  rimeshards: { radius: 1 }, hollowstar: { radius: 3.2 }, wintersgrasp: { radius: 3.8 }, shroudoffrost: { radius: 4 }, frostshell: { radius: 1.2 }, starlesswinter: { radius: 6 }, umbralveil: { radius: 2.6 },
  impactring: { radius: 1.85 }, hitspark: { x: 1.2, z: 0.6, y: 1 }, critburst: { x: 1.2, z: 0.6, y: 1 }, frostnova: { radius: 2.2 }, umbralburst: { radius: 2.2 }, shatter: { radius: 2 }, thermal: { radius: 2.2 }, hemorrhage: { radius: 2 }, detonate: { radius: 2.4 },
  bloodburst: { x: 1.2, z: 0.6, y: 0.9 }, emberdeath: { x: 1.4, z: 0.6 }, boneburst: { x: 1.2, z: 0.6, y: 0.9 }, waxsplash: { x: 1.2, z: 0.6, y: 0.9 },
  slamcrack: { radius: 2.9 }, gravering: { radius: 1.9 }, chainline: { x: -5, z: -2.6, tx: 5, tz: 2.6, power: 1.2, yaw: Math.atan2(10, 5.2) }, cindermeteor: { radius: 2.2 }, bosstoll: { radius: 9 }, naildrive: { radius: 1.7 }, cordpull: { x: -3.6, z: -1.8, tx: 3.6, tz: 1.8, power: 0.8, yaw: Math.atan2(7.2, 3.6) }, coffinlid: { x: -3.1, z: -1.6, tx: 3.1, tz: 1.6, power: 1.6, yaw: Math.atan2(6.2, 3.2), radius: 1.6 }, frostbomb: { radius: 2 }, volatileorb: { radius: 1.6 }, lightningmark: { radius: 1.7 }, poisonpool: { radius: 2.4 }, gravespawn: { radius: 0.9 },
  levelup: { radius: 2.4 }, potion: { radius: 1 }, lootflare: { x: 1.4, z: 0.6, variant: Rarity.Legendary }, portal: { x: 1.6, z: -1 }, herodeath: { radius: 2.2 },
};
/** Effects of the hero stay with him; for the others he steps aside and gives the scale. */
const WITH_HERO = new Set(['penance', 'cindercleave', 'reliquaryward', 'wardshell', 'liftoff', 'requiem', 'changeofvow', 'rimeshards', 'shroudoffrost', 'frostshell', 'umbralveil', 'levelup', 'potion', 'hitspark', 'critburst', 'bloodburst', 'boneburst', 'waxsplash', 'emberdeath', 'lootflare', 'portal', 'chainline']);
const pose = (id: string): Partial<VfxParams> => {
  const p: Partial<VfxParams> = { x: 0, z: 0, radius: 2.4, yaw: 0.9, ...POSE[id] };
  // Round a body, not along a line.
  if (query.has('still')) Object.assign(p, { x: 0, z: 0, tx: 0, tz: 0 });
  if (query.has('r')) p.radius = num('r', 1);
  if (query.has('variant')) p.variant = num('variant', 0);
  if (query.has('power')) p.power = num('power', 1);
  return p;
};
const standHero = (id: string): void => {
  const aside = !WITH_HERO.has(id);
  heroMesh?.position.set(aside ? -(pose(id).radius ?? 2) * 0.75 - 0.9 : 0, 0, aside ? 1.2 : 0);
};

const step = (dt: number): void => {
  U.hero.value.set(hero.x, 0, hero.z);
  world.time += dt;
  world.tick++;
  telegraphs.update(world, dt);
  vfx.onEvents(world);
  world.events.clear();
  vfx.update(world, dt);
  stage.cam.update(hero.x, hero.z, 0, 0, dt);
  stage.render(dt);
};
/** Everything after this runs at a fixed step under our control. */
const takeOver = (): void => void stage.renderer.setAnimationLoop(null);
/** The scene pass renders once per animation frame, whatever the number of render calls. */
const breathe = (): Promise<unknown> => new Promise(requestAnimationFrame);

// ---------------------------------------------------------------- contact sheets
class Sheet {
  private readonly canvas = document.createElement('canvas');
  private readonly ctx = this.canvas.getContext('2d')!;
  private readonly cw: number;
  private readonly ch: number;
  private readonly w: number;
  private readonly h: number;
  constructor(readonly cols: number, rows: number) {
    [this.w, this.h] = (query.get('crop') ?? '640x480').split('x').map(Number) as [number, number];
    this.cw = Math.floor(innerWidth / cols);
    this.ch = Math.round((this.cw * this.h) / this.w);
    this.canvas.width = this.cw * cols;
    this.canvas.height = this.ch * rows;
    this.canvas.style.cssText = 'position:fixed;left:0;top:0';
  }
  /** Must run in the same task as the render. */
  grab(col: number, row: number, label: string): void {
    const src = stage.renderer.domElement;
    const up = num('up', 40);
    this.ctx.drawImage(src, (src.width - this.w) / 2, (src.height - this.h) / 2 - up, this.w, this.h, col * this.cw, row * this.ch, this.cw, this.ch);
    this.ctx.fillStyle = '#9fb';
    this.ctx.font = '12px monospace';
    this.ctx.fillText(label, col * this.cw + 5, row * this.ch + 14);
  }
  show(): void {
    document.body.appendChild(this.canvas);
    g.__shown = true;
  }
}
const MARKS = '-3,1,3,6,11,20,36,60';

async function film(ids: readonly string[]): Promise<void> {
  takeOver();
  const marks = (query.get('marks') ?? MARKS).split(',').map(Number);
  const sheet = new Sheet(marks.length, ids.length);
  for (let row = 0; row < ids.length; row++) {
    const preset = PRESETS.find((p) => p.id === ids[row]);
    if (!preset) throw new Error(`no effect "${ids[row]}"`);
    vfx.clear();
    rng.reseed(11);
    standHero(preset.id);
    // Lets the lights of the row before fade.
    for (let i = 0; i < 40; i++) stage.lights.update(0, 0, 0, DT);
    vfx.play(preset.id, pose(preset.id));
    const hit = Math.round((preset.duration * preset.impactAt) * 60);
    const frames = marks.map((m) => Math.max(0, hit + m));
    const last = Math.max(...frames);
    for (let f = 0; f <= last; f++) {
      await breathe();
      step(DT);
      frames.forEach((at, col) => at === f && sheet.grab(col, row, `${preset.id} ${marks[col]! >= 0 ? '+' : ''}${marks[col]}`));
    }
  }
  sheet.show();
}

// ---------------------------------------------------------------- live views and telegraphs
function crowd(n: number, spread: number): void {
  const e = world.enemies;
  const states = [Status.Burn, Status.Stun | Status.Vulnerable, Status.Warded, Status.Frozen, 0];
  for (let i = 0; i < n; i++) {
    const type = i % 4;
    e.life[i] = Life.Alive;
    e.type[i] = type;
    e.scale[i] = 1;
    e.radius[i] = ENEMIES[type]!.radius;
    const a = i * 2.4;
    const d = spread * Math.sqrt((i + 1) / n);
    e.x[i] = Math.sin(a) * d;
    e.z[i] = Math.cos(a) * d;
    e.seed[i] = (i * 0.37) % 1;
    e.status[i] = states[i % states.length]!;
    e.used++;
    e.alive++;
    const body = heroMesh!.clone();
    body.scale.setScalar(ENEMIES[type]!.height / 1.95);
    body.position.set(e.x[i]!, 0, e.z[i]!);
    (body.material as unknown) = darkBody;
    stage.layers.actors.add(body);
  }
}
const darkBody = new MeshStandardNodeMaterial({ color: 0x3a3630, roughness: 0.85 });

function shots(n: number): void {
  const p = world.projectiles;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    p.active[i] = 1;
    p.kind[i] = i % 7;
    p.team[i] = i % 7 === ProjectileKind.WaxOrb || i % 7 === ProjectileKind.BoneSpear || i % 7 === ProjectileKind.BossOrb ? 1 : 0;
    p.x[i] = Math.sin(a) * 4.2;
    p.z[i] = Math.cos(a) * 4.2;
    p.y[i] = 1.1;
    p.vx[i] = Math.cos(a) * 9;
    p.vz[i] = -Math.sin(a) * 9;
    p.radius[i] = p.kind[i] === ProjectileKind.FrostOrb ? 1.5 : 0.3;
    p.maxLife[i] = 9;
    p.life[i] = 8;
    p.used++;
  }
}
function moveShots(dt: number): void {
  const p = world.projectiles;
  for (let i = 0; i < p.cap; i++) {
    if (!p.active[i]) continue;
    const a = Math.atan2(p.x[i]!, p.z[i]!) + dt * 1.2;
    p.x[i] = Math.sin(a) * 4.2;
    p.z[i] = Math.cos(a) * 4.2;
    p.vx[i] = Math.cos(a) * 6;
    p.vz[i] = -Math.sin(a) * 6;
  }
}

interface Area { damage?: number; kind: number; shape: number; x: number; z: number; r: number; r2?: number; yaw?: number; windup: number; dur?: number; grow?: number; gap?: number; dtype?: number; slot?: number; team?: number }
const AREAS: readonly Area[] = [
  { kind: HazardKind.SlamRed, shape: HazardShape.Circle, x: -6.4, z: -3.2, r: 2.3, windup: 0.9 },
  { kind: HazardKind.ConeRed, shape: HazardShape.Cone, x: -3.2, z: -5.2, r: 4, r2: 1.13, yaw: 0.5, windup: 0.9 },
  { kind: HazardKind.LineRed, shape: HazardShape.Rect, x: 2.4, z: -5.2, r: 7, r2: 1.1, yaw: 1.3, windup: 0.9 },
  { kind: HazardKind.VolatileOrb, shape: HazardShape.Circle, x: -7.2, z: 1.8, r: 1.6, windup: 0.9 },
  { kind: HazardKind.FrostBomb, shape: HazardShape.Circle, x: -3.4, z: 2.6, r: 1.9, windup: 0.9 },
  { kind: HazardKind.LightningMark, shape: HazardShape.Circle, x: 0.2, z: 3.4, r: 1.6, windup: 0.9 },
  { kind: HazardKind.PoisonPool, shape: HazardShape.Circle, x: 3.8, z: 3.2, r: 1.9, windup: 0.9, dur: 4 },
  { kind: HazardKind.FirePatch, shape: HazardShape.Circle, x: 7.2, z: 0.6, r: 2.3, windup: 0.9, dur: 4 },
  { kind: HazardKind.WardWall, shape: HazardShape.Rect, x: 5, z: -2.2, r: 4, r2: 0.35, yaw: 1.2, windup: 0.9, dur: 4 },
  { kind: HazardKind.BellToll, shape: HazardShape.Ring, x: 0, z: -0.8, r: 2.4, r2: 1.1, yaw: 0.4, windup: 0.9, dur: 0.5, grow: 5, gap: 0.5 },
];
const HERO_AREAS: readonly Area[] = [
  { kind: HazardKind.HeroSanctuary, shape: HazardShape.Circle, x: -4, z: 0, r: 3, windup: 0, dur: 8, team: 0 },
  { kind: HazardKind.HeroFrostField, shape: HazardShape.Circle, x: 4, z: 0, r: 3.4, windup: 0, dur: 8, team: 0, slot: Slot.Tactical },
  { kind: HazardKind.FirePatch, shape: HazardShape.Cone, x: 0, z: 2, r: 4.5, r2: 0.96, yaw: 0, windup: 0, dur: 8, team: 0, slot: Slot.Core },
];
function areas(list: readonly Area[]): void {
  const h = world.hazards;
  list.forEach((a) => {
    const i = h.active.indexOf(0);
    h.active[i] = 1;
    h.kind[i] = a.kind;
    h.shape[i] = a.shape;
    h.team[i] = a.team ?? 1;
    h.x[i] = a.x;
    h.z[i] = a.z;
    h.r[i] = a.r;
    h.r2[i] = a.r2 ?? 0;
    h.yaw[i] = a.yaw ?? 0;
    h.t[i] = 0;
    h.windup[i] = a.windup;
    h.dur[i] = a.dur ?? 0;
    h.grow[i] = a.grow ?? 0;
    h.gap[i] = a.gap ?? 0;
    h.slot[i] = a.slot ?? 255;
    h.dtype[i] = a.dtype ?? DamageType.Physical;
    h.damage[i] = a.damage ?? 1;
    h.owner[i] = -1;
    h.fired[i] = 0;
    h.used++;
    world.events.push(Ev.HazardSpawn, i, a.kind, a.x, a.z, Math.sin(h.yaw[i]!), Math.cos(h.yaw[i]!), a.windup, a.r);
  });
}
function moveAreas(dt: number, burst = query.has('burst')): void {
  const h = world.hazards;
  for (let i = 0; i < h.cap; i++) {
    if (!h.active[i]) continue;
    h.t[i]! += dt;
    if (!h.fired[i]) {
      if (h.t[i]! < h.windup[i]!) continue;
      h.fired[i] = 1;
      if (burst) world.events.push(Ev.HazardFire, i, h.kind[i], h.x[i], h.z[i], Math.sin(h.yaw[i]!), Math.cos(h.yaw[i]!), h.r[i], h.dtype[i]);
      if (h.dur[i]! <= 0) {
        h.active[i] = 0;
        h.used--;
      }
      continue;
    }
    h.r[i]! += h.grow[i]! * dt;
    h.r2[i]! += h.shape[i] === HazardShape.Ring ? h.grow[i]! * dt : 0;
    if (h.t[i]! >= h.windup[i]! + h.dur[i]!) {
      h.active[i] = 0;
      h.used--;
    }
  }
}

async function telegraphScene(): Promise<void> {
  takeOver();
  if (heroMesh) heroMesh.position.set(0, 0, 0.6);
  areas(query.has('ours') ? HERO_AREAS : AREAS);
  const until = num('tele', 0.7);
  const marks = query.has('sheet') ? query.get('sheet')!.split(',').map(Number) : [until];
  const sheet = query.has('sheet') ? new Sheet(num('cols', 3), Math.ceil(marks.length / num('cols', 3))) : null;
  const frames = marks.map((m) => Math.round(m * 60));
  const last = Math.max(...frames);
  for (let f = 0; f <= last; f++) {
    await breathe();
    moveAreas(DT);
    step(DT);
    frames.forEach((at, i) => at === f && sheet?.grab(i % sheet.cols, Math.floor(i / sheet.cols), `${marks[i]} s`));
  }
  if (sheet) sheet.show();
  else g.__shown = true;
}

/** Where the hero is measured. The last cord of three and more nails closes the web. */
const NAILED: readonly (readonly [x: number, z: number])[] = [[-3.4, -1.2], [1.6, -3], [4.3, 0.9], [0.9, 3.1], [-3.1, 2.6]];
async function webScene(): Promise<void> {
  takeOver();
  heroMesh?.position.set(1.2, 0, 0.4);
  const f = world.director.boss;
  const n = num('web', 5);
  const { attacks } = ENEMIES[EnemyType.Wright]!;
  const [nail, cord] = [attacks[0]!, attacks[1]!];
  const fuse = WRIGHT_AI.nail.fuse;
  const landed = (n - 1) * 0.3 + fuse;
  const red = landed + cord.windup - WRIGHT_AI.cord.red;
  const pull = landed + cord.windup;
  const held = query.has('held');
  if (held) {
    const e = world.enemies;
    world.boss = 0;
    e.life[0] = Life.Alive;
    e.type[0] = EnemyType.Wright;
    e.tier[0] = Tier.Boss;
    e.scale[0] = 1;
    e.radius[0] = ENEMIES[EnemyType.Wright]!.radius;
    e.x[0] = 1.4;
    e.used = e.alive = 1;
    const body = heroMesh!.clone();
    body.scale.setScalar(ENEMIES[EnemyType.Wright]!.height / 1.95);
    body.position.set(1.4, 0, 0);
    (body.material as unknown) = darkBody;
    stage.layers.actors.add(body);
    heroMesh?.position.set(-1.6, 0, 1.4);
  }
  const at = (t: number): number => Math.round(t * 60);
  const marks = (query.get('sheet') ?? '0.7,1.2,2.4,3.2,3.9,4.2').split(',').map(Number);
  const cols = num('cols', 3);
  const sheet = new Sheet(cols, Math.ceil(marks.length / cols));
  for (let k = 0, last = at(Math.max(...marks)); k <= last; k++) {
    await breathe();
    for (let i = 0; i < n; i++) {
      if (k !== at(i * 0.3)) continue;
      const [x, z] = NAILED[i]!;
      f.nailX[i] = x;
      f.nailZ[i] = z;
      f.nailT[i] = -fuse;
      f.nails++;
      areas([{ kind: HazardKind.CoffinNail, shape: HazardShape.Circle, x, z, r: nail.radius, windup: fuse }]);
    }
    if (k === at(landed)) f.web = Web.Slack;
    if (k === at(red)) {
      f.web = Web.Red;
      f.bound = held ? 1 : 0;
      f.taut = ((1 << cordCount(f)) - 1) & ~(query.has('slack') ? 1 << num('slack', 0) : 0);
      for (let i = 0; i < cordCount(f); i++) {
        if (!(f.taut & (1 << i))) continue;
        const [x, z] = NAILED[i]!;
        const [tx, tz] = NAILED[(i + 1) % n]!;
        areas([{ kind: HazardKind.Cord, shape: HazardShape.Rect, x, z, r: Math.hypot(tx - x, tz - z), r2: cord.radius, yaw: Math.atan2(tx - x, tz - z), windup: WRIGHT_AI.cord.red, damage: 0 }]);
      }
    }
    if (k === at(pull)) {
      f.web = Web.None;
      f.taut = f.bound = 0;
      f.nailEnd = 0.6;
      if (held) world.events.push(Ev.BossBound, 0, 0, 1.4, 0, 0, 0, WRIGHT_AI.bind.seconds);
    }
    for (let i = 0; i < f.nails; i++) f.nailT[i]! += DT;
    if (f.nailEnd >= 0 && (f.nailEnd -= DT) < 0) f.nails = 0;
    moveAreas(DT, true);
    step(DT);
    marks.forEach((m, i) => at(m) === k && sheet.grab(i % cols, Math.floor(i / cols), `${m} s`));
  }
  sheet.show();
}

// ---------------------------------------------------------------- measurements
async function memory(): Promise<void> {
  takeOver();
  const read = (): Record<string, number> => ({ ...(stage.renderer.info.memory as unknown as Record<string, number>), shared: liveResources() });
  telegraphs.dispose();
  vfx.dispose();
  stage.render(0);
  await breathe();
  const rows: Record<string, unknown>[] = [{ at: 'empty', ...read() }];
  for (let k = 0; k < 3; k++) {
    const v = createVfx(stage);
    const t = createTelegraphs(stage);
    await v.warmup();
    rows.push({ at: `created ${k}`, ...read() });
    t.dispose();
    v.dispose();
    stage.render(0);
    await breathe();
    rows.push({ at: `disposed ${k}`, ...read() });
  }
  g.__mem = rows;
  g.__shown = true;
}

async function load(): Promise<void> {
  await vfx.warmup();
  takeOver();
  const { renderer } = stage;
  await renderer.setAnimationLoop(null);
  renderer.frameAutoUpdate = false;
  const timer = new GPUTimer(renderer);
  const BATCH = 10;
  let f = 0;
  let busy = false;
  const heavy = ['penance', 'cindercleave', 'gallowschains', 'wardshell', 'requiem', 'wintersgrasp', 'starlesswinter', 'slamcrack', 'chainline', 'cindermeteor', 'bosstoll', 'volatileorb'];
  const act = (): void => {
    if (busy) {
      moveShots(DT);
      if (f % 50 === 0) for (const id of heavy) vfx.play(id, { ...pose(id), x: ((f + id.length) % 7) - 3, z: (id.length % 5) - 2 });
      if (f % 4 === 0) vfx.play('hitspark', { x: Math.sin(f) * 4, z: Math.cos(f) * 3, y: 1 });
      if (f % 9 === 0) vfx.play('bloodburst', { x: Math.cos(f) * 4, z: Math.sin(f) * 3, y: 1 });
    }
    f++;
  };
  /** Other programs share the GPU of this machine: the lower quartile is closest to the undisturbed cost. */
  const low = (v: number[]): number => +(v.sort((a, b) => a - b)[v.length >> 2] ?? -1).toFixed(2);
  const measure = async (rounds: number): Promise<Record<string, number>> => {
    const gpu: number[] = [];
    const cpu: number[] = [];
    let draws = 0;
    for (let r = 0; r < rounds; r++) {
      await breathe();
      timer.begin();
      const t0 = performance.now();
      for (let k = 0; k < BATCH; k++) {
        renderer.updateFrame(DT);
        act();
        step(DT);
        draws = Math.max(draws, renderer.info.render.drawCalls);
      }
      const spent = (performance.now() - t0) / BATCH;
      let done = false;
      const pending = timer.end().finally(() => void (done = true));
      while (!done) {
        renderer.updateFrame(0);
        await breathe();
      }
      const t = await pending;
      if (r < 2 || !t) continue;
      cpu.push(spent);
      gpu.push(t.delta / BATCH);
    }
    return { gpuMs: low(gpu), cpuMs: low(cpu), draws };
  };
  const empty = await measure(14);
  crowd(40, 8);
  const bodies = await measure(14);
  shots(20);
  areas(AREAS);
  busy = true;
  const full = await measure(24);
  // Script cost alone, without rendering.
  const t0 = performance.now();
  for (let k = 0; k < 600; k++) {
    act();
    telegraphs.update(world, DT);
    vfx.update(world, DT);
  }
  const scriptMs = +((performance.now() - t0) / 600).toFixed(3);
  renderer.frameAutoUpdate = true;
  g.__load = { backend: stage.backend, size: [innerWidth, innerHeight], empty, bodies, full, scriptMs, heavy: vfx.heavy, active: vfx.active };
  g.__shown = true;
}

// ---------------------------------------------------------------- pages
if (query.has('film')) await film(query.get('film') === 'all' ? PRESETS.map((p) => p.id) : query.get('film')!.split(','));
else if (query.has('tele')) await telegraphScene();
else if (query.has('web')) await webScene();
else if (query.has('mem')) await memory();
else if (query.has('load')) await load();
else {
  const one = query.get('vfx');
  const list = one ? [one] : PRESETS.map((p) => p.id);
  const cols = 8;
  const gap = 9;
  const replay = (i: number): void => {
    const p = pose(list[i]!);
    const ox = one ? 0 : ((i % cols) - (cols - 1) / 2) * gap;
    const oz = one ? 0 : (Math.floor(i / cols) - 2) * gap;
    const shift = { x: (p.x ?? 0) + ox, z: (p.z ?? 0) + oz };
    vfx.play(list[i]!, { ...p, ...shift, tx: (p.tx ?? p.x ?? 0) + ox, tz: (p.tz ?? p.z ?? 0) + oz, duration: PRESETS.find((q) => q.id === list[i])!.duration });
  };
  if (one) standHero(one);
  if (query.has('live')) {
    list.length = 0;
    const only = query.get('live');
    if (only !== 'shots') crowd(15, 5);
    if (only !== 'crowd') shots(only === 'shots' ? 14 : 7);
    vfx.play('wardshell', { radius: 1.2, duration: 60 });
  }
  if (query.has('p')) {
    takeOver();
    rng.reseed(11);
    replay(0);
    const total = Math.round(PRESETS.find((q) => q.id === one)!.duration * num('p', 0.5) * 60);
    for (let f = 0; f <= total; f++) {
      await breathe();
      step(DT);
    }
    g.__shown = true;
  } else {
    const wait = list.map((id) => 0.4 + PRESETS.find((q) => q.id === id)!.duration);
    const left = list.map((_, i) => (i % 10) * 0.05);
    addEventListener('click', () => left.fill(0));
    onFrame((dt) => {
      world.tick++;
      for (let i = 0; i < list.length; i++) {
        left[i]! -= dt;
        if (left[i]! > 0) continue;
        left[i] = wait[i]!;
        replay(i);
      }
      moveShots(dt);
      moveAreas(dt);
      telegraphs.update(world, dt);
      vfx.onEvents(world);
      world.events.clear();
      vfx.update(world, dt);
      if ((g.__t as number) > num('after', 0.5)) g.__shown = true;
    });
  }
}
