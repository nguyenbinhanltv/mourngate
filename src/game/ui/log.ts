import { Ev } from '../core/events';
import { LootKind, Rarity, Tier } from '../core/ids';
import type { World } from '../sim/world';
import { shownName } from '../systems/item-gen';
import { formatNumber } from './combat-text';
import { RARITY_COLORS } from './loot-labels';
import { eliteName } from './nameplates';

const LINES = 6;
/** Seconds a line stays, and the fade at its end (hud.css). */
const LIFE = 9;
/** Coins that jump into the purse one after the other count up in one line. */
const GATHER = 1.6;

type Coin = 'gold' | 'ash' | 'sigils';
const COIN: Readonly<Record<Coin, { color: string; text: (n: number) => string }>> = {
  gold: { color: '#cbb46a', text: (n) => `+${formatNumber(n)} gold` },
  ash: { color: '#b3aca2', text: (n) => `+${formatNumber(n)} ash` },
  sigils: { color: '#9fb4dc', text: (n) => `+${formatNumber(n)} ${n === 1 ? 'grave sigil' : 'grave sigils'}` },
};
const SYSTEM = '#cbd07e';
const COMBAT = '#cf6a4b';

interface Line { el: HTMLElement; left: number; since: number; coin: Coin | ''; sum: number }

/** What happened lately, bottom left: finds, fallen elites, levels. ref: hud.md chat. */
export class MessageLog {
  private readonly box = document.createElement('div');
  /** Oldest first, the same order as in the document. */
  private readonly lines: Line[] = [];

  constructor(parent: HTMLElement) {
    this.box.className = 'hud-log';
    this.box.setAttribute('role', 'log');
    for (let i = 0; i < LINES; i++) {
      const el = document.createElement('p');
      el.hidden = true;
      this.box.append(el);
      this.lines.push({ el, left: 0, since: 0, coin: '', sum: 0 });
    }
    parent.append(this.box);
  }

  onEvents(w: World, level: number): void {
    const q = w.events;
    for (let i = 0; i < q.count; i++) {
      const e = q.items[i]!;
      if (e.type === Ev.LootPickup) this.found(w, e.w, e.b, e.v);
      else if (e.type === Ev.EnemyDeath && e.w === Tier.Elite) this.say(`${eliteName(w.enemies.seed[e.a]!)} is laid to rest`, COMBAT);
      else if (e.type === Ev.LevelUp) this.say(`You have reached level ${e.a > 0 ? e.a : level}`, SYSTEM);
      // In the night it was the bell.
      else if (e.type === Ev.HeroDeath && !w.director.night) this.say('You have fallen', COMBAT);
    }
  }

  private found(w: World, kind: number, rarity: number, value: number): void {
    if (kind === LootKind.Gold) this.gather('gold', value);
    else if (kind === LootKind.Material) this.gather(rarity >= Rarity.Legendary ? 'sigils' : 'ash', value);
    else if (kind === LootKind.Item) {
      const item = w.lootItems.get(value);
      if (item) this.say(shownName(item), RARITY_COLORS[item.rarity] ?? RARITY_COLORS[0]);
    }
  }

  private gather(coin: Coin, n: number): void {
    const { color, text } = COIN[coin];
    let line = this.lines.find((l) => l.left > 0 && l.coin === coin && l.since < GATHER);
    if (!line) {
      line = this.say(text(n), color);
      line.coin = coin;
    }
    line.sum += n;
    line.since = 0;
    line.left = LIFE;
    line.el.textContent = text(line.sum);
  }

  say(text: string, color: string): Line {
    const line = this.lines.shift()!;
    this.lines.push(line);
    line.left = LIFE;
    line.since = 0;
    line.coin = '';
    line.sum = 0;
    line.el.textContent = text;
    line.el.style.color = color;
    line.el.hidden = false;
    line.el.classList.remove('is-old');
    this.box.append(line.el);
    return line;
  }

  update(dt: number): void {
    for (const l of this.lines) {
      if (l.left <= 0) continue;
      l.since += dt;
      l.left -= dt;
      if (l.left <= 0) l.el.hidden = true;
      else if (l.left < 1) l.el.classList.add('is-old');
    }
  }

  clear(): void {
    for (const l of this.lines) {
      l.left = 0;
      l.el.hidden = true;
    }
  }
}
