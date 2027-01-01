import { TAU } from '../core/constants';
import { AFFIX_NAMES, BellRule, EnemyState, Life, Tier } from '../core/ids';
import { LOOKS } from '../core/looks';
import { clamp01, lerp } from '../core/math';
import type { IsoCam } from '../render/types';
import { crossesOver } from '../sim/bells';
import { BOSS, ENEMIES } from '../sim/tuning';
import type { World } from '../sim/world';
import { BELL_RGB } from './bell-words';
import { css, fbm, FONT, HUD_LIGHT, iconCanvas, makeCanvas, Relief, type Ctx } from './icons';
import type { DangerTones, Look } from './look';

/** The one full-screen canvas for everything anchored in the world: enemy bars, loot labels, combat text. */
export class Overlay {
  readonly ctx: Ctx;
  /** Device pixels per CSS pixel, and per 1 % of the screen height. */
  dpr = 1;
  u = 7.2;
  width = 0;
  height = 0;
  private x0 = 0;
  private y0 = 0;
  private x1 = 0;
  private y1 = 0;

  constructor(parent: HTMLElement) {
    this.ctx = makeCanvas(1, 1);
    this.ctx.canvas.className = 'hud-overlay';
    parent.append(this.ctx.canvas);
  }

  resize(cssWidth: number, cssHeight: number, dpr: number, unit: number): void {
    this.dpr = dpr;
    this.u = unit * dpr;
    this.width = this.ctx.canvas.width = Math.round(cssWidth * dpr);
    this.height = this.ctx.canvas.height = Math.round(cssHeight * dpr);
    this.x0 = this.y0 = this.x1 = this.y1 = 0;
  }

  /** Clears only what the last frame drew. */
  begin(): void {
    if (this.x1 > this.x0) this.ctx.clearRect(this.x0, this.y0, this.x1 - this.x0, this.y1 - this.y0);
    this.x0 = this.width;
    this.y0 = this.height;
    this.x1 = this.y1 = 0;
  }

  /** Every drawer reports the box it touched. */
  touch(x: number, y: number, w: number, h: number): void {
    this.x0 = Math.max(0, Math.min(this.x0, Math.floor(x) - 1));
    this.y0 = Math.max(0, Math.min(this.y0, Math.floor(y) - 1));
    this.x1 = Math.min(this.width, Math.max(this.x1, Math.ceil(x + w) + 1));
    this.y1 = Math.min(this.height, Math.max(this.y1, Math.ceil(y + h) + 1));
  }
}

/** Positions of one layout, in CSS pixels snapped to device pixels. */
export class Frame {
  readonly u: number;
  readonly d: number;
  constructor(readonly width: number, readonly height: number, readonly dpr: number) {
    // Narrow windows shrink the whole HUD like the panels do (ui/panels/ui.css).
    this.u = Math.min(height / 100, width * 0.0075);
    this.d = this.u * dpr;
  }
  snap(v: number): number {
    return Math.round(v * this.dpr) / this.dpr;
  }
  /** Places a canvas; x from the centre line, y from the top or, when `bottom`, as if the screen were 100 units high. */
  place(c: HTMLCanvasElement, x: number, y: number, bottom = false): void {
    const top = bottom ? this.height - (100 - y) * this.u : y * this.u;
    c.style.cssText = `left:${this.snap(this.width / 2 + x * this.u)}px;top:${this.snap(top)}px;width:${c.width / this.dpr}px;height:${c.height / this.dpr}px`;
  }
}

const GIVEN = ['Orvane', 'Maudric', 'Ysolt', 'Hesper', 'Corwick', 'Brannoch', 'Ulmere', 'Tamsin', 'Edric', 'Wenna', 'Godwine', 'Sable', 'Aldous', 'Merewen', 'Piers', 'Oslac'] as const;
const BYNAME = ['Tallowmouth', 'the Unburied', 'Nailbiter', 'Greyhand', 'Ropewalker', 'the Choirless', 'Hollow-Eye', 'Candlethief', 'Lastknell', 'the Saltless', 'Coffinwright', 'Gravelung', 'the Unshriven', 'Rustbell', 'Mudcrown', 'the Kneeling'] as const;
/** Stable for one spawn: elites keep their name for as long as they live. */
export function eliteName(seed: number): string {
  const n = Math.floor(clamp01(seed) * 65535);
  return `${GIVEN[n & 15]!} ${BYNAME[(n >> 4) & 15]!}`;
}
export function affixList(mask: number): string[] {
  const out: string[] = [];
  for (let b = 0; b < 16; b++) if (mask & (1 << b) && AFFIX_NAMES[1 << b]) out.push(AFFIX_NAMES[1 << b]!);
  return out;
}

const PLATES = 10;
/** Units (1 % of the screen height). ref: hud.md world-bars. */
const COMMON = { w: 5.8, h: 0.8 } as const;
const CHAMPION = { w: 6.4, h: 1 } as const;
const ELITE = { w: 18.8, h: 1.8, plate: 26, above: 5.2, below: 5.4 } as const;
const ENGAGE = 13;
/** What a bar keeps clear of, in units: half the width of the hero with his arms, the gap between two bars, and the way from the feet to a bar below them. */
const CLEAR = { half: 2.6, gap: 0.45, foot: 0.7 } as const;
/** Share of the way per second that a bar slides to its new place: nearly all of it in 0.15 s. */
const SLIDE = 18;
/** The hero with the crest of his helm, metres. */
const HERO_TOP = 2.05;
/** Bell Across the Water: the light over those on whom a blow would toll, and the arrow that points at them, half as wide as it is high. */
const ACROSS = css(BELL_RGB[BellRule.Far]!);
const ARROW = { half: 0.95, high: 1.5, above: 0.55 } as const;

const _p = { x: 0, y: 0, visible: false };

/**
 * Top of a common bar around `cx` whose usual place is `cy`: at the feet of its owner if it would lie on the hero, then off the
 * `count` bars in `placed` (centre and top of each). All in device pixels, `u` of them per unit. `low`: it is at the feet now, and
 * stays there until there is clearly room at the head again, or it would jump to and fro.
 */
export function freePlace(cx: number, cy: number, foot: number, u: number, hero: Readonly<{ x: number; top: number; foot: number }>, placed: Float32Array, count: number, low: boolean): number {
  const high = CHAMPION.h * u;
  const more = low ? u : 0;
  const under = Math.abs(cx - hero.x) < (COMMON.w / 2 + CLEAR.half) * u + more && cy + high > hero.top - more;
  const onHim = under && cy < hero.foot + more;
  // Away from him: up from his head, down from his feet.
  const way = under ? 1 : -1;
  const wide = (COMMON.w + CLEAR.gap) * u;
  const step = high + CLEAR.gap * u;
  let to = onHim ? Math.max(foot, cy) : cy;
  for (let k = 0; k < count; k++) {
    // `placed` holds single precision: without the tolerance a bar exactly one step away counts as too close, for ever.
    if (Math.abs(placed[k * 2]! - cx) >= wide || Math.abs(placed[k * 2 + 1]! - to) >= step - 0.01) continue;
    to = placed[k * 2 + 1]! + way * step;
    // The new place may be taken as well. Every round moves it on in the same direction, so this ends.
    k = -1;
  }
  return to;
}

/** Bars above enemies: plain ones once hurt, framed ones with name and affixes for elites. */
export class Nameplates {
  /** Life share the dark tail still shows, per enemy slot. */
  private readonly tail: Float32Array;
  private readonly plateOf: Int16Array;
  private readonly owner = new Int16Array(PLATES).fill(-1);
  private readonly ownerSeed = new Float32Array(PLATES);
  private readonly used = new Float64Array(PLATES);
  private readonly plates: Ctx[] = [];
  private frame: HTMLCanvasElement | null = null;
  private frameNo = 0;
  /** Device pixels from the usual place of a bar to where it is now, and the frame that drew it last. */
  private readonly shift: Float32Array;
  private readonly seen: Float64Array;
  /** Centre and top of the common bars of this frame. */
  private readonly placed: Float32Array;
  private count = 0;
  /** The hero on the screen, device pixels. */
  private readonly hero = { x: 0, top: 0, foot: 0 };

  constructor(capacity: number, private readonly look: Look) {
    this.tail = new Float32Array(capacity).fill(1);
    this.plateOf = new Int16Array(capacity).fill(-1);
    this.shift = new Float32Array(capacity);
    this.seen = new Float64Array(capacity).fill(-1);
    this.placed = new Float32Array(capacity * 2);
    for (let i = 0; i < PLATES; i++) this.plates.push(makeCanvas(1, 1));
  }

  resize(u: number): void {
    for (const p of this.plates) {
      p.canvas.width = Math.ceil(ELITE.plate * u);
      p.canvas.height = Math.ceil((ELITE.above + ELITE.below) * u);
    }
    this.owner.fill(-1);
    this.plateOf.fill(-1);
    const r = new Relief(ELITE.w + 1.6, ELITE.h + 0.8, u);
    const x0 = 0.8;
    const x1 = ELITE.w + 0.8;
    const y1 = ELITE.h + 0.4;
    r.limb(x0 + 0.1, 0.5, 0, 0.15, x1 - 0.1, 0.5, 0, 0.15, 'iron').limb(x0 + 0.1, y1 - 0.12, 0, 0.15, x1 - 0.1, y1 - 0.12, 0, 0.15, 'iron');
    r.limb(x0 + 0.1, 0.5, 0, 0.15, x0 + 0.1, y1 - 0.12, 0, 0.15, 'iron').limb(x1 - 0.1, 0.5, 0, 0.15, x1 - 0.1, y1 - 0.12, 0, 0.15, 'iron');
    r.nail(x0 + 0.35, 1.3, 0.05, 1.3, 0.62, 0.1).nail(x1 - 0.35, 1.3, x1 + 0.75, 1.3, 0.62, 0.1);
    this.frame = r.render(0.2, HUD_LIGHT);
  }

  /** Screen height of the head above the ground, metres. */
  static headOf(w: World, i: number): number {
    return (ENEMIES[w.enemies.type[i]!]?.height ?? 1.8) * w.enemies.scale[i]! + w.enemies.y[i]!;
  }

  draw(o: Overlay, w: World, cam: IsoCam, alpha: number, dt: number): void {
    const e = w.enemies;
    const h = w.hero;
    const u = o.u;
    this.frameNo++;
    this.count = 0;
    const hx = lerp(h.px, h.x, alpha);
    const hz = lerp(h.pz, h.z, alpha);
    cam.worldToScreen(hx, 0, hz, _p);
    this.hero.x = _p.x * o.dpr;
    this.hero.foot = _p.y * o.dpr;
    cam.worldToScreen(hx, HERO_TOP, hz, _p);
    this.hero.top = _p.y * o.dpr;
    for (let i = 0; i < e.cap; i++) {
      if (e.life[i] !== Life.Alive) {
        this.tail[i] = 1;
        continue;
      }
      const tier = e.tier[i]!;
      if (tier === Tier.Boss) continue;
      const share = clamp01(e.hp[i]! / Math.max(1, e.maxHp[i]!));
      const lag = collapse(this.tail[i]!, share, dt);
      this.tail[i] = this.tail[i]! < share ? share : lag;
      const elite = tier === Tier.Elite;
      const calls = w.bells.rule === BellRule.Far && crossesOver(w, i);
      if (share >= 1 && !calls && !(elite && e.state[i] !== EnemyState.Spawn && e.state[i] !== EnemyState.Idle)) continue;
      const x = lerp(e.px[i]!, e.x[i]!, alpha);
      const z = lerp(e.pz[i]!, e.z[i]!, alpha);
      if (elite && share >= 1 && !calls && (x - h.x) ** 2 + (z - h.z) ** 2 > ENGAGE * ENGAGE) continue;
      cam.worldToScreen(x, Nameplates.headOf(w, i), z, _p);
      if (!_p.visible) continue;
      const cx = Math.round(_p.x * o.dpr);
      let cy = Math.round(_p.y * o.dpr - (elite ? 3.6 : 1.3) * u);
      if (!elite && LOOKS.bars) {
        cam.worldToScreen(x, e.y[i]!, z, _p);
        cy = this.clear(i, cx, cy, _p.y * o.dpr + CLEAR.foot * u, u, dt);
      }
      if (elite) this.drawElite(o, w, i, cx, cy, share);
      else this.drawCommon(o, cx, cy, share, this.tail[i]!, e.shield[i]! / Math.max(1, e.maxHp[i]!), tier === Tier.Champion, calls);
      if (calls) drawArrow(o, cx, cy - (elite ? ELITE.above : ARROW.above) * u);
    }
  }

  /** Slides the bar of enemy `i` from its usual place at `cy` to one that is free, and remembers it. */
  private clear(i: number, cx: number, cy: number, foot: number, u: number, dt: number): number {
    const fresh = this.seen[i] !== this.frameNo - 1;
    this.seen[i] = this.frameNo;
    const to = freePlace(cx, cy, foot, u, this.hero, this.placed, this.count, !fresh && this.shift[i]! > CHAMPION.h * u);
    this.placed[this.count * 2] = cx;
    this.placed[this.count * 2 + 1] = to;
    this.count++;
    this.shift[i] = fresh ? to - cy : this.shift[i]! + (to - cy - this.shift[i]!) * Math.min(1, dt * SLIDE);
    return Math.round(cy + this.shift[i]!);
  }

  /** `called`: a blow on this one makes the Bell Across the Water toll, so his bar lies in its light. */
  private drawCommon(o: Overlay, cx: number, cy: number, share: number, tail: number, shield: number, champion: boolean, called: boolean): void {
    const { ctx, u } = o;
    const size = champion ? CHAMPION : COMMON;
    const w = Math.round(size.w * u);
    const h = Math.max(4, Math.round(size.h * u));
    const x = cx - (w >> 1);
    const b = Math.max(1, Math.round(u * (called ? 0.24 : 0.13)));
    ctx.fillStyle = called ? ACROSS : champion ? this.look.danger.champion : '#050607';
    ctx.fillRect(x - b, cy - b, w + b * 2, h + b * 2);
    ctx.fillStyle = '#0c0a0a';
    ctx.fillRect(x, cy, w, h);
    paintLife(ctx, x, cy, w, h, share, tail, shield, this.look.danger);
    o.touch(x - b, cy - b, w + b * 2, h + b * 2);
  }

  private drawElite(o: Overlay, w: World, i: number, cx: number, cy: number, share: number): void {
    const { ctx, u } = o;
    const e = w.enemies;
    const plate = this.plateFor(w, i, u).canvas;
    const px = Math.round(cx - plate.width / 2);
    const py = Math.round(cy - ELITE.above * u);
    ctx.drawImage(plate, px, py);
    const bw = Math.round(ELITE.w * u);
    const bh = Math.round(ELITE.h * u);
    const x = cx - (bw >> 1);
    ctx.fillStyle = '#07090a';
    ctx.fillRect(x, cy, bw, bh);
    const inX = Math.round(u * 0.42);
    const inY = Math.round(u * 0.42);
    paintLife(ctx, x + inX, cy + inY, bw - inX * 2, bh - inY * 2, share, this.tail[i]!, e.shield[i]! / Math.max(1, e.maxHp[i]!), this.look.danger);
    if (this.frame) ctx.drawImage(this.frame, Math.round(x - 0.8 * u), Math.round(cy - 0.4 * u));
    // Stagger grows from the centre outwards, as on the boss bar.
    const s = clamp01(e.stagger[i]!);
    if (s > 0.01) {
      const full = e.state[i] === EnemyState.Stun && s > 0.98;
      const sw = (bw - inX * 2) * s;
      ctx.fillStyle = '#050607';
      ctx.fillRect(x + inX, cy + bh + u * 0.1, bw - inX * 2, u * 0.42);
      ctx.fillStyle = full ? '#8fb9c4' : '#a39c88';
      ctx.fillRect(cx - sw / 2, cy + bh + u * 0.14, sw, u * 0.32);
    }
    o.touch(px, py, plate.width, plate.height);
  }

  /** Name, kind and affix discs are painted once per elite into a pooled canvas. */
  private plateFor(w: World, i: number, u: number): Ctx {
    const e = w.enemies;
    let slot = this.plateOf[i]!;
    if (slot >= 0 && this.owner[slot] === i && this.ownerSeed[slot] === e.seed[i]) {
      this.used[slot] = this.frameNo;
      return this.plates[slot]!;
    }
    slot = 0;
    for (let k = 1; k < PLATES; k++) if (this.used[k]! < this.used[slot]!) slot = k;
    this.owner[slot] = i;
    this.ownerSeed[slot] = e.seed[i]!;
    this.used[slot] = this.frameNo;
    this.plateOf[i] = slot;
    const c = this.plates[slot]!;
    const cx = c.canvas.width / 2;
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.shadowColor = 'rgba(0,0,0,0.95)';
    c.shadowBlur = u * 0.35;
    c.shadowOffsetY = u * 0.1;
    c.font = `${1.95 * u}px ${FONT.body}`;
    for (let pass = 0; pass < 2; pass++) {
      c.fillStyle = '#d9d98f';
      c.fillText(eliteName(e.seed[i]!), cx, 1.75 * u);
      c.fillStyle = '#c6c9c4';
      c.fillText(ENEMIES[e.type[i]!]?.name ?? '', cx, 4.05 * u);
    }
    c.shadowColor = 'transparent';
    const list = affixList(e.affix[i]!);
    const size = 2.5 * u;
    const pitch = 2.78 * u;
    list.forEach((name, k) => c.drawImage(iconCanvas(name), cx + (k - (list.length - 1) / 2) * pitch - size / 2, (ELITE.above + ELITE.h + 0.75) * u, size, size));
    return c;
  }
}

/** Strike this one: an arrow whose tip stands at (cx, tip). */
function drawArrow(o: Overlay, cx: number, tip: number): void {
  const { ctx, u } = o;
  const half = ARROW.half * u;
  const high = ARROW.high * u;
  ctx.beginPath();
  ctx.moveTo(cx, tip);
  ctx.lineTo(cx - half, tip - high);
  ctx.lineTo(cx, tip - high * 0.72);
  ctx.lineTo(cx + half, tip - high);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#050607';
  ctx.lineWidth = 0.42 * u;
  ctx.stroke();
  ctx.fillStyle = ACROSS;
  ctx.fill();
  o.touch(cx - half - u, tip - high - u, half * 2 + u * 2, high + u * 2);
}

/** The dark tail of a hit is gone after 50 to 100 ms, whatever its length. ref: hud-enemy-trail. */
const collapse = (tail: number, share: number, dt: number): number => Math.max(share, tail - dt * Math.max(1.6, (tail - share) * 40));

/** Life of one enemy: what is left, what the last blow took, and the ward in front of it. All shares of the maximum. */
export function paintLife(ctx: Ctx, x: number, y: number, w: number, h: number, share: number, tail: number, shield: number, tone: DangerTones): void {
  const fill = Math.round(w * share);
  if (tail > share) {
    ctx.fillStyle = tone.tail;
    ctx.fillRect(x + fill, y, Math.round(w * (tail - share)), h);
  }
  ctx.fillStyle = tone.bar[1];
  ctx.fillRect(x, y, fill, h);
  ctx.fillStyle = tone.bar[0];
  ctx.fillRect(x, y, fill, Math.max(1, Math.round(h * 0.38)));
  ctx.fillStyle = tone.bar[2];
  ctx.fillRect(x, y + h - Math.max(1, Math.round(h * 0.2)), fill, Math.max(1, Math.round(h * 0.2)));
  if (shield > 0) {
    ctx.fillStyle = tone.ward;
    ctx.fillRect(x, y, Math.round(w * clamp01(shield)), Math.max(1, Math.round(h * 0.45)));
  }
}

// ================================================================ bar of the current enemy

const TOP = { half: 28, h: 9.4 } as const;
const BOSS_FILL = { w: 45.8, y: 3.75, h: 1.3 } as const;
/** Stagger line under the fill; the lower rail runs below it. */
const STAGGER_Y = 5.8;
const RAIL_Y = 6.55;
const FOE_BOX = { w: 30.6, y: 3.3, h: 1.95 } as const;
const FOE_FILL = { w: 29.6, h: 1.0 } as const;
/** Slow light in the blood of the bar, pictures per second. */
const SHIMMER = 12;
const LEAVE = 0.45;

/** Life of the boss, or of the enemy under the cursor, at the top of the screen. */
export class TopBar {
  private readonly c = makeCanvas(1, 1);
  private back: HTMLCanvasElement | null = null;
  private rails: HTMLCanvasElement | null = null;
  private cloud: HTMLCanvasElement | null = null;
  private gleam: HTMLCanvasElement | null = null;
  private glow: HTMLCanvasElement | null = null;
  private d = 7.2;
  private shown = -1;
  private shownSeed = -1;
  private tail = 1;
  private key = -1;
  private time = 0;
  private leave = 0;

  constructor(parent: HTMLElement, private readonly look: Look) {
    this.c.canvas.className = 'hud-top';
    this.c.canvas.hidden = true;
    parent.append(this.c.canvas);
  }

  resize(f: Frame): void {
    this.d = f.d;
    const c = this.c.canvas;
    c.width = Math.ceil(TOP.half * 2 * f.d);
    c.height = Math.ceil(TOP.h * f.d);
    f.place(c, -TOP.half, 0);
    this.rails = paintBossRails(f.d);
    const w = Math.round(BOSS_FILL.w * f.d);
    const h = Math.round(BOSS_FILL.h * f.d);
    this.cloud = paintStrip(w, h, 14, (v, o, p) => {
      const l = Math.max(0, v - 0.36) * 1.9;
      o[p] = 24 + l * 104;
      o[p + 1] = 14 + l * 88;
      o[p + 2] = 52 + l * 150;
      o[p + 3] = 255;
    });
    this.glow = paintBellGlow(f.d);
    this.recolor();
    this.shown = -1;
  }

  /** The colours of danger were changed. */
  recolor(): void {
    const [r, g, b] = this.look.danger.gleam;
    this.gleam = paintStrip(Math.round(BOSS_FILL.w * this.d), Math.round(BOSS_FILL.h * this.d), 7, (v, o, p) => {
      o[p] = r;
      o[p + 1] = g;
      o[p + 2] = b;
      o[p + 3] = Math.max(0, v - 0.46) * 420;
    });
    this.key = -1;
  }

  reset(): void {
    this.shown = this.key = -1;
    this.leave = 0;
    this.c.canvas.hidden = true;
    this.c.canvas.classList.remove('is-leaving');
  }

  update(w: World, enemy: number, dt: number): void {
    const el = this.c.canvas;
    this.time += dt;
    if (enemy < 0) {
      if (this.shown < 0) return;
      // Only the bar of a fallen boss lingers and warps away; others are gone at once.
      if (this.leave === 0 && w.enemies.tier[this.shown] === Tier.Boss) {
        this.leave = LEAVE;
        el.classList.add('is-leaving');
      }
      this.leave -= dt;
      if (this.leave <= 0) this.reset();
      return;
    }
    const e = w.enemies;
    const boss = e.tier[enemy] === Tier.Boss;
    if (enemy !== this.shown || e.seed[enemy] !== this.shownSeed) {
      this.reset();
      this.shown = enemy;
      this.shownSeed = e.seed[enemy]!;
      this.back = boss ? this.paintBoss(ENEMIES[e.type[enemy]!]!.name) : this.paintFoe(w, enemy);
      this.tail = clamp01(e.hp[enemy]! / e.maxHp[enemy]!);
      el.hidden = false;
    }
    const share = clamp01(e.hp[enemy]! / e.maxHp[enemy]!);
    this.tail = collapse(this.tail, share, dt);
    const d = this.d;
    const width = (boss ? BOSS_FILL.w : FOE_FILL.w) * d;
    const fill = Math.round(share * width);
    const tail = Math.round(this.tail * width);
    const stagger = Math.round(clamp01(e.stagger[enemy]!) * 400);
    const shield = e.shield[enemy]! > 0 ? 1 : 0;
    const stunned = e.state[enemy] === EnemyState.Stun ? 1 : 0;
    const key = (((((fill * 4096 + tail) * 512 + stagger) * 4 + shield * 2 + stunned) * 64) + (Math.floor(this.time * SHIMMER) % 64));
    if (key === this.key) return;
    this.key = key;
    const c = this.c;
    c.clearRect(0, 0, el.width, el.height);
    c.drawImage(this.back!, 0, 0);
    if (boss) this.drawBoss(share, fill, tail, stagger / 400, shield === 1, stunned === 1);
    else this.drawFoe(fill, tail, shield === 1);
  }

  private drawBoss(share: number, fill: number, tail: number, stagger: number, shield: boolean, stunned: boolean): void {
    const c = this.c;
    const d = this.d;
    const mid = TOP.half * d;
    const x = Math.round(mid - (BOSS_FILL.w / 2) * d);
    const y = Math.round(BOSS_FILL.y * d);
    const h = Math.round(BOSS_FILL.h * d);
    const W = Math.round(BOSS_FILL.w * d);
    if (shield) drift(c, this.cloud!, x, y, W, h, this.time * 2.2 * d);
    const tone = this.look.danger;
    c.fillStyle = tone.bossTail;
    c.fillRect(x + fill, y, tail - fill, h);
    if (fill > 0) {
      blood(c, x, y, fill, h, shield ? tone.warded : tone.boss, tone.end, d);
      c.globalAlpha = shield ? 0.8 : 0.4;
      drift(c, this.gleam!, x, y, fill, h, this.time * 1.1 * d);
      c.globalAlpha = 1;
    }
    for (let i = 1; i < BOSS.phases.length; i++) mark(c, x + BOSS.phases[i]! * BOSS_FILL.w * d, y, share <= BOSS.phases[i]!, tone.mark, d);
    const half = stagger * (BOSS_FILL.w / 2) * d;
    const sy = Math.round(STAGGER_Y * d);
    const sh = Math.max(2, Math.round(0.42 * d));
    if (half > 0) {
      const lit = stunned || stagger >= 1;
      const g = c.createLinearGradient(0, sy, 0, sy + sh);
      g.addColorStop(0, lit ? '#c2e6ee' : '#a8a294');
      g.addColorStop(1, lit ? '#5e98a0' : '#69645a');
      c.fillStyle = g;
      c.fillRect(mid - half, sy, half * 2, sh);
    }
    // The bell hangs in front of the stagger line and lights up while the boss is down.
    const bx = mid - 1.4 * d;
    if (stunned) c.drawImage(this.glow!, mid - this.glow!.width / 2, 7.1 * d - this.glow!.height / 2);
    c.drawImage(this.rails!, bx, 5.3 * d, 2.8 * d, 3.7 * d, bx, 5.3 * d, 2.8 * d, 3.7 * d);
    if (!stunned) return;
    c.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 2; k++) c.drawImage(this.rails!, bx, 5.3 * d, 2.8 * d, 3.7 * d, bx, 5.3 * d, 2.8 * d, 3.7 * d);
    c.globalCompositeOperation = 'source-over';
  }

  private drawFoe(fill: number, tail: number, shield: boolean): void {
    const d = this.d;
    const x = Math.round((TOP.half - FOE_FILL.w / 2) * d);
    const h = Math.round(FOE_FILL.h * d);
    const y = Math.round((FOE_BOX.y + (FOE_BOX.h - FOE_FILL.h) / 2) * d);
    const tone = this.look.danger;
    this.c.fillStyle = tone.foeTail;
    this.c.fillRect(x + fill, y, tail - fill, h);
    if (fill > 0) {
      blood(this.c, x, y, fill, h, shield ? tone.warded : tone.foe, tone.end, d);
      this.c.globalAlpha = 0.5;
      drift(this.c, this.gleam!, x, y, fill, h, this.time * 1.4 * d);
      this.c.globalAlpha = 1;
    }
    if (shield) {
      this.c.strokeStyle = 'rgba(168,196,216,0.8)';
      this.c.lineWidth = Math.max(1, 0.16 * d);
      this.c.strokeRect(x, y, FOE_FILL.w * d, h);
    }
  }

  private paintBoss(name: string): HTMLCanvasElement {
    const d = this.d;
    const c = makeCanvas(TOP.half * 2 * d, TOP.h * d);
    const mid = TOP.half * d;
    const plate = c.createLinearGradient(mid - 24.5 * d, 0, mid + 24.5 * d, 0);
    plate.addColorStop(0, 'rgba(6,7,8,0)');
    plate.addColorStop(0.09, 'rgba(6,7,8,0.9)');
    plate.addColorStop(0.91, 'rgba(6,7,8,0.9)');
    plate.addColorStop(1, 'rgba(6,7,8,0)');
    c.fillStyle = plate;
    c.fillRect(mid - 24.5 * d, 0.3 * d, 49 * d, 5.4 * d);
    c.drawImage(this.rails!, 0, 0);
    const x = Math.round(mid - (BOSS_FILL.w / 2) * d);
    const y = Math.round(BOSS_FILL.y * d);
    const W = Math.round(BOSS_FILL.w * d);
    const h = Math.round(BOSS_FILL.h * d);
    const b = 0.3 * d;
    c.fillStyle = '#0b0c12';
    c.fillRect(x - b, y - b, W + b * 2, h + b * 2);
    const cold = c.createLinearGradient(x, 0, x + W, 0);
    cold.addColorStop(0, '#27323c');
    cold.addColorStop(0.3, '#33305a');
    cold.addColorStop(0.5, '#6d5fc0');
    cold.addColorStop(0.7, '#33305a');
    cold.addColorStop(1, '#27323c');
    c.fillStyle = cold;
    c.fillRect(x - b, y - b, W + b * 2, Math.max(1, 0.16 * d));
    c.fillRect(x - b, y + h + b * 0.5, W + b * 2, Math.max(1, 0.16 * d));
    c.fillStyle = '#000004';
    c.fillRect(x, y, W, h);
    c.fillStyle = '#05080a';
    c.fillRect(x, (STAGGER_Y - 0.07) * d, W, 0.56 * d);
    c.font = `${1.66 * d}px ${FONT.title}`;
    c.letterSpacing = `${0.13 * d}px`;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.shadowColor = '#000';
    c.shadowBlur = 0.4 * d;
    c.fillStyle = '#cdc9c6';
    c.fillText(name.toUpperCase(), mid, 2.6 * d);
    return c.canvas;
  }

  private paintFoe(w: World, i: number): HTMLCanvasElement {
    const e = w.enemies;
    const d = this.d;
    const c = makeCanvas(TOP.half * 2 * d, TOP.h * d);
    const mid = TOP.half * d;
    const elite = e.tier[i]! >= Tier.Elite;
    const soft = c.createLinearGradient(mid - 17 * d, 0, mid + 17 * d, 0);
    soft.addColorStop(0, 'rgba(0,0,0,0)');
    soft.addColorStop(0.3, 'rgba(0,0,0,0.4)');
    soft.addColorStop(0.7, 'rgba(0,0,0,0.4)');
    soft.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = soft;
    c.fillRect(mid - 17 * d, 0.7 * d, 34 * d, 2.5 * d);
    const x = Math.round(mid - (FOE_BOX.w / 2) * d);
    const y = Math.round(FOE_BOX.y * d);
    const W = Math.round(FOE_BOX.w * d);
    const h = Math.round(FOE_BOX.h * d);
    c.fillStyle = 'rgba(3,3,4,0.92)';
    c.fillRect(x, y, W, h);
    c.strokeStyle = '#46474a';
    c.lineWidth = Math.max(1, 0.12 * d);
    c.strokeRect(x + 0.5, y + 0.5, W - 1, h - 1);
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.shadowColor = '#000';
    c.shadowBlur = 0.45 * d;
    c.font = `${1.8 * d}px ${FONT.body}`;
    c.fillStyle = elite ? '#dbe592' : '#e2e7e6';
    c.fillText(elite ? eliteName(e.seed[i]!) : ENEMIES[e.type[i]!]!.name, mid, 2.62 * d);
    const traits = elite || e.affix[i] ? affixList(e.affix[i]!) : [];
    if (traits.length > 0) {
      c.font = `${1.62 * d}px ${FONT.body}`;
      const gap = 1.1 * d;
      const icon = 1.95 * d;
      let total = -gap;
      for (const t of traits) total += icon + 0.4 * d + c.measureText(t).width + gap;
      let at = mid - total / 2;
      c.textAlign = 'left';
      c.fillStyle = '#d6e2e7';
      for (const t of traits) {
        c.drawImage(iconCanvas(t.toLowerCase()), at, 5.5 * d, icon, icon);
        at += icon + 0.4 * d;
        c.fillText(t, at, 7.05 * d);
        at += c.measureText(t).width + gap;
      }
    }
    return c.canvas;
  }
}

/** Fill with a lit upper edge and a bright line where it ends. */
function blood(c: Ctx, x: number, y: number, w: number, h: number, tone: DangerTones['boss'], end: string, d: number): void {
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, tone[0]);
  g.addColorStop(0.3, tone[1]);
  g.addColorStop(1, tone[2]);
  c.fillStyle = g;
  c.fillRect(x, y, w, h);
  c.fillStyle = end;
  c.fillRect(x + w - Math.max(1, 0.14 * d), y, Math.max(1, 0.14 * d), h);
}

/** Endless strip that drifts to the left inside a window. */
function drift(c: Ctx, strip: HTMLCanvasElement, x: number, y: number, w: number, h: number, shift: number): void {
  if (w <= 0) return;
  const W = strip.width;
  const from = Math.floor(shift) % W;
  const first = Math.min(w, W - from);
  c.drawImage(strip, from, 0, first, h, x, y, first, h);
  if (first < w) c.drawImage(strip, 0, 0, w - first, h, x + first, y, w - first, h);
}

/** Limit of a phase: lit and pointing down until the life falls below it, then grey and pointing up. */
function mark(c: Ctx, x: number, y: number, passed: boolean, lit: DangerTones['mark'], d: number): void {
  const w = 0.78 * d;
  const top = y - 0.62 * d;
  const low = y + 0.5 * d;
  const tri = (k: number): void => {
    c.beginPath();
    c.moveTo(x - w * k, passed ? low : top);
    c.lineTo(x + w * k, passed ? low : top);
    c.lineTo(x, passed ? top : low);
    c.closePath();
  };
  tri(1);
  c.fillStyle = '#0a0a0b';
  c.fill();
  tri(0.74);
  const g = c.createLinearGradient(0, top, 0, low);
  g.addColorStop(0, passed ? '#8a8a84' : lit[0]);
  g.addColorStop(1, passed ? '#4b4b48' : lit[1]);
  c.fillStyle = g;
  c.fill();
}

/** Upper rail, lower rail with nail ends, and the small bell in the middle. */
function paintBossRails(d: number): HTMLCanvasElement {
  const W = TOP.half * 2;
  const m = TOP.half;
  const r = new Relief(W, TOP.h, d);
  r.limb(m - 23.6, 0.42, 0, 0.32, m + 23.6, 0.42, 0, 0.32, 'iron');
  r.limb(m - 24.6, RAIL_Y, 0, 0.24, m + 24.6, RAIL_Y, 0, 0.24, 'iron');
  for (const s of [-1, 1]) {
    r.nail(m + s * 22.6, 0.42, m + s * 24.4, 0.1, 0.55, 0.1);
    r.nail(m + s * 22.9, RAIL_Y, m + s * 27.3, RAIL_Y - 0.4, 0.85, 0.05).nail(m + s * 24.2, RAIL_Y - 0.95, m + s * 23.4, RAIL_Y + 0.85, 0.45, 0.2);
    r.nail(m + s * 23.3, RAIL_Y - 0.55, m + s * 22.8, RAIL_Y + 0.65, 0.34, 0.2);
    r.chain(m + s * 1.7, 0.42, m + s * 6.6, 0.42, 0.1, 0.24, 0.62);
    r.chain(m + s * 1.5, RAIL_Y + 0.15, m + s * 4.6, RAIL_Y + 0.03, 0.18, 0.24, 0.62);
  }
  r.ball(m, 0.45, 0.1, 0.75, 0.42, 0.4, 0, 'iron');
  r.ring(m, 5.85, 0.1, 0.42, 0.42, 0.14, 'iron');
  r.turned(m, 6.05, 8.15, 0.25, (t) => (t < 0.1 ? 0.3 + t * 3 : 0.55 + 0.25 * t + 0.5 * t ** 4 + (t > 0.9 ? 0.08 : 0)), 'iron');
  r.ball(m, 8.35, 0.2, 0.22, 0.22, 0.3, 0, 'iron');
  return r.render(0.25, HUD_LIGHT);
}

/** The bell rings while the boss is staggered. */
function paintBellGlow(d: number): HTMLCanvasElement {
  const S = 7;
  const c = makeCanvas(S * d, S * d);
  const m = (S / 2) * d;
  const g = c.createRadialGradient(m, m, 0, m, m, m);
  g.addColorStop(0, 'rgba(208,244,250,0.95)');
  g.addColorStop(0.18, 'rgba(147,205,216,0.7)');
  g.addColorStop(0.5, 'rgba(88,143,144,0.25)');
  g.addColorStop(1, 'rgba(88,143,144,0)');
  c.fillStyle = g;
  c.fillRect(0, 0, S * d, S * d);
  c.strokeStyle = 'rgba(214,246,250,0.75)';
  c.lineWidth = 0.14 * d;
  for (const r of [1.7, 2.5]) {
    c.beginPath();
    c.arc(m, m, r * d, 0, TAU);
    c.stroke();
  }
  return c.canvas;
}

/** Soft clouds in a strip that repeats horizontally; `cells` = noise cells per 100 px. */
function paintStrip(w: number, h: number, cells: number, paint: (v: number, out: Uint8ClampedArray, p: number) => void): HTMLCanvasElement {
  const c = makeCanvas(w, h, true);
  const img = c.createImageData(w, h);
  const k = cells / (h * 8);
  for (let x = 0; x < w; x++) {
    const t = x / w;
    for (let y = 0; y < h; y++) {
      const v = lerp(fbm(x * k + 40, y * k * 0.7, 3), fbm((x - w) * k + 40, y * k * 0.7, 3), t);
      // Blending two noises flattens them in the middle; this restores the contrast.
      paint(0.5 + (v - 0.5) * (1 + 1.6 * t * (1 - t)), img.data, (y * w + x) * 4);
    }
  }
  c.putImageData(img, 0, 0);
  return c.canvas;
}
