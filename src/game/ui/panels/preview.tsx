import { useEffect, useRef, type ReactNode } from 'react';
import type { GameSettings } from '../../api';
import { TAU } from '../../core/constants';
import { HitFlag } from '../../core/events';
import { clamp01 } from '../../core/math';
import type { IsoCam } from '../../render/types';
import { CombatText } from '../combat-text';
import { Globe, GLOBE } from '../globes';
import { css, fbm, makeCanvas, noise2, type Ctx } from '../icons';
import { Look } from '../look';
import { paintLife } from '../nameplates';

/** Height of the picture in the units of the panels; its places are counted in them too. */
const TALL = 23;
/** Seconds of one round: the warning fills, the blow falls, the numbers fly. */
const ROUND = 3.2;
const BLOW = 1.5;
const RING = { x: 13.2, y: 13.6, rx: 11.2, ry: 6.4 } as const;
const FOE = { x: 33, foot: 21.6, bar: 7.8, w: 8.4, h: 0.8 } as const;
const HITS: readonly (readonly [at: number, amount: number, flags: number])[] = [
  [0.15, 1240, 0], [0.55, 1386, HitFlag.Crit], [0.95, 1172, 0], [BLOW + 0.1, 9277, HitFlag.Crit], [BLOW + 0.5, 1310, 0], [BLOW + 0.95, 1264, 0],
];
/** Life of the enemy after so many of the hits. */
const LIFE = [1, 0.9, 0.79, 0.7, 0.38, 0.29, 0.2] as const;

/** A moment of a fight, painted with the real parts of the HUD, so that a setting shows what it does while it is moved. */
class Moment {
  private readonly c: Ctx;
  private readonly look = new Look();
  private readonly text = new CombatText();
  private readonly globe = new Globe(true, this.look);
  private readonly floor: HTMLCanvasElement;
  private readonly d: number;
  private readonly body = new Path2D(BODY);
  private t = 0;
  private tail = 1;
  /** The camera of the numbers: they rise over the life bar of the enemy. */
  private readonly cam: Pick<IsoCam, 'worldToScreen'>;

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = Math.round(canvas.clientWidth * devicePixelRatio);
    canvas.height = Math.round(canvas.clientHeight * devicePixelRatio);
    this.c = canvas.getContext('2d')!;
    this.d = canvas.height / TALL;
    this.floor = paintFloor(canvas.width, canvas.height, this.d);
    this.globe.resize(this.d);
    this.text.resize(this.d);
    this.cam = {
      worldToScreen: (_x, _y, _z, out) => {
        out.x = FOE.x * this.d;
        out.y = (FOE.bar - 0.6) * this.d;
        out.visible = true;
      },
    };
  }

  draw(s: GameSettings, dt: number): void {
    const { c, d, look } = this;
    const size = look.numberScale;
    look.read(s);
    if (size !== look.numberScale) this.text.resize(d, look.numberScale);
    const before = this.t;
    this.t = (before + dt) % ROUND;
    let hits = 0;
    for (const [at, amount, flags] of HITS) {
      if (at <= this.t) hits++;
      if (at > before && at <= this.t && s.damageNumbers) this.text.add(0, 0, 0, 0, amount, flags);
    }
    if (this.t < before) this.tail = 1;
    c.clearRect(0, 0, c.canvas.width, c.canvas.height);
    c.drawImage(this.floor, 0, 0);
    this.warning();
    this.foe(LIFE[hits]!, dt);
    this.text.draw({ ctx: c, dpr: 1, u: d, touch: () => undefined }, this.cam, dt);
    this.globe.update(dt, 0.2, 0, null);
    c.drawImage(this.globe.canvas, c.canvas.width - (GLOBE.canvas + 0.8) * d, ((TALL - GLOBE.canvas) / 2) * d);
  }

  private warning(): void {
    const { c, d, t, look } = this;
    const { fill, rim } = look.danger.ground;
    const wind = clamp01(t / BLOW);
    const gone = clamp01((t - BLOW) / 0.7);
    const area = (k: number): void => {
      c.beginPath();
      c.ellipse(RING.x * d, RING.y * d, RING.rx * k * d, RING.ry * k * d, 0, 0, TAU);
    };
    c.fillStyle = css(fill, 0.16 * (1 - gone));
    area(1);
    c.fill();
    c.fillStyle = css(fill, 0.3 * (1 - gone));
    area(wind);
    c.fill();
    c.strokeStyle = css(rim, 0.95 * (1 - gone));
    c.lineWidth = Math.max(1.5, 0.34 * d);
    area(1);
    c.stroke();
    if (t < BLOW) return;
    c.save();
    c.globalCompositeOperation = 'lighter';
    c.fillStyle = css([255, 246, 226], 0.85 * look.flashes * (1 - gone) ** 3);
    area(1);
    c.fill();
    c.restore();
  }

  private foe(life: number, dt: number): void {
    const { c, d, look } = this;
    this.tail = Math.max(life, this.tail - dt * 1.6);
    c.save();
    c.translate(FOE.x * d, FOE.foot * d);
    c.scale(d, d);
    c.fillStyle = 'rgba(0,0,0,0.5)';
    c.beginPath();
    c.ellipse(0, 0, 4, 1.3, 0, 0, TAU);
    c.fill();
    const cloth = c.createLinearGradient(-4, -10, 4, 0);
    cloth.addColorStop(0, '#5b6a6e');
    cloth.addColorStop(0.45, '#2b3436');
    cloth.addColorStop(1, '#0d1112');
    c.fillStyle = cloth;
    c.fill(this.body);
    c.fillStyle = '#050607';
    c.beginPath();
    c.ellipse(0.1, -9.3, 1.1, 1.5, 0, 0, TAU);
    c.fill();
    c.restore();
    const w = Math.round(FOE.w * d);
    const h = Math.round(FOE.h * d);
    const x = Math.round((FOE.x - FOE.w / 2) * d);
    const y = Math.round(FOE.bar * d);
    const rim = Math.max(1, Math.round(0.14 * d));
    c.fillStyle = look.danger.champion;
    c.fillRect(x - rim * 2, y - rim * 2, w + rim * 4, h + rim * 4);
    c.fillStyle = '#050607';
    c.fillRect(x - rim, y - rim, w + rim * 2, h + rim * 2);
    paintLife(c, x, y, w, h, life, this.tail, life > 0.75 ? 0.4 : 0, look.danger);
  }
}
/** One of the dead in a hood and a torn robe, 11 units tall, its feet at the origin, and the hollow of the hood. */
const BODY = 'M0-11.6C1.4-11.4 2.2-10 2.1-8.6 3.2-8.2 3.9-7 4.1-5.2L5-2.2 4.2-1.9 3.3-4.2C3.3-2.4 3.7-1 4.2 0.2L3-0.2 2.3 0.5 1.2-0.1 0.1 0.6-1-0.1-2.1 0.5-2.9-0.2-4 0.3C-3.6-1-3.2-2.4-3.2-4.2L-4.2-1.9-5-2.2-4.1-5.2C-3.9-7-3.2-8.2-2.1-8.6-2.2-10-1.4-11.4 0-11.6Z';

function paintFloor(w: number, h: number, d: number): HTMLCanvasElement {
  const c = makeCanvas(w, h);
  const img = c.createImageData(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / d;
    const v = y / d;
    // Flagstones as the camera sees them: turned by 45 degrees and foreshortened, darker towards the edges.
    const a = (u + v * 1.7) / 9;
    const b = (u - v * 1.7) / 9 + 40;
    const joint = Math.min(a % 1, b % 1);
    const slab = 0.86 + 0.28 * noise2(Math.floor(a) * 7.3, Math.floor(b) * 3.1);
    const k = (0.6 + fbm(u * 0.7, v * 1.2, 4) * 0.8) * slab * (joint < 0.03 ? 0.55 : 1) * (1 - 0.55 * Math.abs(v / TALL - 0.55) * 2);
    const at = (y * w + x) * 4;
    img.data[at] = 38 * k;
    img.data[at + 1] = 43 * k;
    img.data[at + 2] = 45 * k;
    img.data[at + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return c.canvas;
}

export function Preview({ settings }: { settings: GameSettings }): ReactNode {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let moment = new Moment(ref.current!);
    let raf = 0;
    let last = performance.now();
    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);
      moment.draw(settings, Math.min(0.05, (now - last) / 1000));
      last = now;
    };
    raf = requestAnimationFrame(tick);
    const resize = (): void => { moment = new Moment(ref.current!); };
    addEventListener('resize', resize);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener('resize', resize);
    };
  }, [settings]);
  return <canvas ref={ref} className="preview" role="img" aria-label="How a fight looks with these settings: a ground warning, a champion losing life, damage numbers and the life globe of a hero in danger" />;
}
