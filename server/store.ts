import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { WORDS_KEPT, type Count, type Facts, type Word } from '../src/contracts/server.ts';

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
/** YYYY-MM-DD in UTC. The only time that is ever kept. */
export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const fileIn = (folder: string): string => join(folder, 'mourngate.db');

/** Megabytes that the database may grow to. The volume has 1 Gi, and the log of a write can be as large once more. */
const MOST_MB = 256;
/** Messages may fill this share of it, so that counting goes on when somebody floods them. */
const SHARE_OF_WORDS = 0.75;
/** Different sums of one day. A release has about fifty and a few languages; the rest is somebody who makes them up. */
const MOST_SUMS = 2000;
/** Milliseconds to wait for another writer. There is none but a person with a shell, and everybody waits meanwhile. */
const PATIENCE = 1000;
/** Messages that the owner's command holds in memory. */
const AT_ONCE = 50;

const TABLES = `
  CREATE TABLE IF NOT EXISTS words (id INTEGER PRIMARY KEY, day TEXT NOT NULL, about TEXT NOT NULL, words TEXT NOT NULL, facts TEXT) STRICT;
  CREATE INDEX IF NOT EXISTS words_by_day ON words (day);
  CREATE TABLE IF NOT EXISTS counts (day TEXT NOT NULL, build TEXT NOT NULL, step TEXT NOT NULL, value TEXT NOT NULL, sum INTEGER NOT NULL, PRIMARY KEY (day, build, step, value)) STRICT, WITHOUT ROWID;
`;

export interface KeptWord extends Word { day: string }
export interface Sum { day: string; build: string; step: string; value: string; sum: number }

/** The database has no room for this. */
export class Full extends Error {
  override readonly name = 'Full';
}

/** Everything that is kept: messages with the day they came, and sums. The one writer of the file. */
export class Store {
  readonly #db: DatabaseSync;
  readonly #now: () => number;
  /** The day of the last clearing out. */
  #tidied = '';
  readonly #addWord: StatementSync;
  readonly #raise: StatementSync;
  readonly #begin: StatementSync;
  readonly #sumsOf: StatementSync;
  readonly #dropWords: StatementSync;
  readonly #used: StatementSync;

  constructor(folder: string, now: () => number, mostMb = MOST_MB) {
    mkdirSync(folder, { recursive: true });
    this.#now = now;
    const db = new DatabaseSync(fileIn(folder), { timeout: PATIENCE });
    this.#db = db;
    // WAL: a stop in the middle of a write leaves the last whole state. The root of the pod is read-only, so what does
    // not fit in memory has no other place to go.
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA temp_store = MEMORY; PRAGMA journal_size_limit = 4194304');
    // What is deleted is overwritten and not only forgotten.
    db.exec('PRAGMA secure_delete = ON');
    db.exec(TABLES);
    const { page_size } = db.prepare('PRAGMA page_size').get() as { page_size: number };
    const pages = Math.floor((mostMb * 1024 * 1024) / page_size);
    db.exec(`PRAGMA max_page_count = ${pages}`);
    this.#addWord = db.prepare('INSERT INTO words (day, about, words, facts) VALUES (?, ?, ?, ?)');
    this.#raise = db.prepare('UPDATE counts SET sum = sum + 1 WHERE day = ? AND build = ? AND step = ? AND value = ?');
    this.#begin = db.prepare('INSERT INTO counts (day, build, step, value, sum) VALUES (?, ?, ?, ?, 1)');
    this.#sumsOf = db.prepare('SELECT count(*) AS n FROM counts WHERE day = ?');
    this.#dropWords = db.prepare('DELETE FROM words WHERE day <= ?');
    this.#used = db.prepare(`SELECT page_count - freelist_count AS n, ${Math.floor(pages * SHARE_OF_WORDS)} AS most FROM pragma_page_count, pragma_freelist_count`);
  }

  /** Throws when the file cannot be read. */
  look(): void {
    this.#sumsOf.get('');
  }

  addWord({ about, words, facts }: Word): void {
    this.tidy();
    const { n, most } = this.#used.get() as { n: number; most: number };
    if (n >= most) throw new Full('messages');
    this.#addWord.run(dayOf(this.#now()), about, words, facts && JSON.stringify(facts));
  }

  /** All steps of a bundle or none. */
  addCount({ build, steps }: Count): void {
    this.tidy();
    const day = dayOf(this.#now());
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      for (const [step, value] of steps) {
        if (this.#raise.run(day, build, step, value).changes) continue;
        if ((this.#sumsOf.get(day) as { n: number }).n >= MOST_SUMS) throw new Full('sums');
        this.#begin.run(day, build, step, value);
      }
      this.#db.exec('COMMIT');
    } catch (e) {
      // A full disk has taken everything back by itself.
      if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
      throw e;
    }
  }

  /** Deletes the messages that are too old, once a day. */
  tidy(): void {
    const today = dayOf(this.#now());
    if (today === this.#tidied) return;
    const { changes } = this.#dropWords.run(dayOf(this.#now() - WORDS_KEPT * DAY));
    // The log of the writes still has them until it is begun anew.
    if (changes) this.#db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    this.#tidied = today;
  }

  close(): void {
    this.#db.close();
  }
}

/** For the owner: reads the file beside the service that writes it. `since` is a day. */
export class Reader {
  readonly #db: DatabaseSync;

  constructor(folder: string) {
    this.#db = new DatabaseSync(fileIn(folder), { readOnly: true, timeout: PATIENCE });
  }

  /** A few at a time: the messages of a flood would not fit into the memory of the pod, and the service sits in the same one. */
  *words(since: string): Generator<KeptWord> {
    const next = this.#db.prepare(`SELECT id, day, about, words, facts FROM words WHERE day >= ? AND id > ? ORDER BY id LIMIT ${AT_ONCE}`);
    for (let last = 0; ;) {
      const rows = next.all(since, last) as unknown as (Omit<KeptWord, 'facts'> & { id: number; facts: string | null })[];
      for (const { id, facts, ...row } of rows) {
        last = id;
        yield { ...row, facts: facts === null ? null : (JSON.parse(facts) as Facts) };
      }
      if (rows.length < AT_ONCE) return;
    }
  }

  counts(since: string): Sum[] {
    return this.#db.prepare('SELECT day, build, step, value, sum FROM counts WHERE day >= ? ORDER BY day, build, step, value').all(since) as unknown as Sum[];
  }

  close(): void {
    this.#db.close();
  }
}
