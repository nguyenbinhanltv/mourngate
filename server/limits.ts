import { createHmac, randomBytes } from 'node:crypto';
import { isIPv6 } from 'node:net';
import { dayOf, HOUR } from './store.ts';

export type Kind = 'word' | 'count';
/** Requests within an hour: of one address, and of everybody together. */
export const LIMITS: Readonly<Record<Kind, { address: number; all: number }>> = {
  word: { address: 6, all: 40 },
  count: { address: 120, all: 6000 },
};
/** So many addresses are told apart within an hour. Whoever comes later is held by the limit for everybody alone. */
const MOST_ADDRESSES = 20_000;

/** Whoever has one address of version 6 has the other 2^64 of its network as well. */
function networkOf(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!isIPv6(plain)) return plain;
  const [head = '', tail = ''] = plain.split('::');
  const left = head.split(':').filter(Boolean);
  const right = tail.split(':').filter(Boolean);
  const gap = plain.includes('::') ? Math.max(0, 8 - left.length - right.length) : 0;
  return [...left, ...Array<string>(gap).fill('0'), ...right].slice(0, 4).map((part) => parseInt(part, 16)).join(':');
}

/**
 * Who has asked how often. An address is only kept as a hash, only in memory and only until the hour is over, and the
 * salt of the hash is thrown away every day. Nothing of it reaches the disk or the log.
 */
export class Limits {
  readonly #now: () => number;
  #hour = -1;
  #day = '';
  #salt = randomBytes(32);
  readonly #asked: Record<Kind, Map<string, number>> = { word: new Map(), count: new Map() };
  readonly #taken: Record<Kind, number> = { word: 0, count: 0 };

  constructor(now: () => number) {
    this.#now = now;
  }

  #turn(): void {
    const now = this.#now();
    const hour = Math.floor(now / HOUR);
    if (hour === this.#hour) return;
    this.#hour = hour;
    for (const kind of ['word', 'count'] as const) {
      this.#asked[kind].clear();
      this.#taken[kind] = 0;
    }
    if (dayOf(now) === this.#day) return;
    this.#day = dayOf(now);
    this.#salt = randomBytes(32);
  }

  /** False when this address has asked too often in this hour. */
  knock(kind: Kind, address: string): boolean {
    this.#turn();
    const asked = this.#asked[kind];
    const who = createHmac('sha256', this.#salt).update(networkOf(address)).digest('base64');
    const times = asked.get(who) ?? 0;
    if (times >= LIMITS[kind].address) return false;
    if (times > 0 || asked.size < MOST_ADDRESSES) asked.set(who, times + 1);
    return true;
  }

  /** False when everybody together has sent enough for this hour. */
  room(kind: Kind): boolean {
    this.#turn();
    if (this.#taken[kind] >= LIMITS[kind].all) return false;
    this.#taken[kind]++;
    return true;
  }
}
