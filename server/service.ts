import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { COUNT_PATH, MAX_BODY, WORD_PATH } from '../src/contracts/server.ts';
import { HOUR, type Store } from './store.ts';
import type { Kind, Limits } from './limits.ts';
import { readCount, readWord } from './validate.ts';

/**
 * The whole face of the service: two addresses that take something, and one that says whether it is well. Nothing that
 * was sent can be read here. Every request is taken for hostile, and an answer never repeats what the request said.
 */
export interface Parts {
  store: Store;
  limits: Limits;
  now: () => number;
  /** Gets troubles of the service itself. Never anything about who asked, or what. */
  log: (line: string) => void;
}

const HEALTH_PATH = '/api/healthz';
const KINDS: Readonly<Record<string, Kind>> = { [WORD_PATH]: 'word', [COUNT_PATH]: 'count' };

/** Milliseconds for the head of a request and for all of it. Who is slower is cut off. */
const SLOWEST_HEAD = 5000;
const SLOWEST = 10_000;
/** Longer than the 60 s for which the ingress keeps a connection, or it would sometimes write into one that has just been closed. */
const KEEP_OPEN = 65_000;
/** The ingress needs a handful. */
const MOST_CONNECTIONS = 256;

/** Why a request is turned away: status and a few words. */
class Refusal extends Error {
  readonly status: number;
  constructor(status: number, why: string) {
    super(why);
    this.status = status;
  }
}

/** A browser always says where a POST comes from. Programs can say what they like: docs/deployment.md, section 8. */
function fromOurPage({ headers: { origin, host, 'sec-fetch-site': site } }: IncomingMessage): boolean {
  return host !== undefined && (origin === `https://${host}` || origin === `http://${host}`) && (site === undefined || site === 'same-origin');
}

/** Who stands behind Cloudflare and the ingress. Whoever goes round Cloudflare writes here what he likes, so the limits for everybody do not ask for it. */
function addressOf({ headers, socket }: IncomingMessage): string {
  const said = headers['cf-connecting-ip'] ?? headers['x-real-ip'];
  return typeof said === 'string' ? said : (socket.remoteAddress ?? '');
}

function bodyOf(req: IncomingMessage): Promise<Uint8Array> {
  return new Promise((done, fail) => {
    const parts: Uint8Array[] = [];
    let size = 0;
    req.on('data', (part: Uint8Array) => {
      size += part.length;
      if (size > MAX_BODY) fail(new Refusal(413, 'too long'));
      else parts.push(part);
    });
    req.on('end', () => done(Buffer.concat(parts)));
    req.on('error', () => fail(new Refusal(400, 'cut off')));
    req.on('close', () => fail(new Refusal(400, 'cut off')));
  });
}

async function take(kind: Kind, req: IncomingMessage, { store, limits }: Parts): Promise<void> {
  if (!fromOurPage(req)) throw new Refusal(403, 'not from the game');
  if (!/^application\/json(?:; ?charset=utf-8)?$/i.test(req.headers['content-type'] ?? '') || req.headers['content-encoding']) throw new Refusal(415, 'not plain JSON');
  if (Number(req.headers['content-length'] ?? 0) > MAX_BODY) throw new Refusal(413, 'too long');
  // Before the body is read, and also for what turns out to be nonsense.
  if (!limits.knock(kind, addressOf(req))) throw new Refusal(429, 'too often');
  const body = await bodyOf(req);
  const room = (): void => {
    if (!limits.room(kind)) throw new Refusal(429, 'too many');
  };
  if (kind === 'word') {
    const word = readWord(body);
    if (!word) throw new Refusal(400, 'not a message');
    room();
    store.addWord(word);
  } else {
    const count = readCount(body);
    if (!count) throw new Refusal(400, 'not a count');
    room();
    store.addCount(count);
  }
}

async function answer(req: IncomingMessage, res: ServerResponse, parts: Parts): Promise<void> {
  const { url = '', method } = req;
  if (url === HEALTH_PATH) {
    if (method !== 'GET') throw new Refusal(405, 'only GET');
    parts.store.look();
    send(res, 200, 'ok');
    return;
  }
  const kind = Object.hasOwn(KINDS, url) ? KINDS[url] : undefined;
  if (!kind) throw new Refusal(404, 'nothing here');
  if (method !== 'POST') throw new Refusal(405, 'only POST');
  await take(kind, req, parts);
  send(res, 204);
}

function send(res: ServerResponse, status: number, text = ''): void {
  if (res.destroyed) return;
  res.statusCode = status;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // What is left of a refused request is not read: the connection ends with the answer.
  if (status >= 400) res.setHeader('Connection', 'close');
  if (text) res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(text ? `${text}\n` : undefined);
}

/** The code of an error alone. Its text could carry something out of a request. */
export function codeOf(e: unknown): string {
  const { code, errcode, name } = e as { code?: string; errcode?: number; name?: string };
  return [code ?? name, errcode].filter((x) => x !== undefined).join(' ');
}

export function createService(parts: Parts): Server {
  /** When the last trouble was written down: one line a minute, or a flood would fill the log. */
  let loggedAt = -Infinity;
  const trouble = (e: unknown): void => {
    if (parts.now() - loggedAt < HOUR / 60) return;
    loggedAt = parts.now();
    parts.log(`could not answer: ${codeOf(e)}`);
  };
  const server = createServer(
    { headersTimeout: SLOWEST_HEAD, requestTimeout: SLOWEST, connectionsCheckingInterval: 1000, keepAliveTimeout: KEEP_OPEN, maxHeaderSize: 8192 },
    (req, res) => {
      answer(req, res, parts).catch((e: unknown) => {
        if (e instanceof Refusal) return send(res, e.status, e.message);
        trouble(e);
        send(res, 503, 'not now');
      });
    },
  );
  server.maxConnections = MOST_CONNECTIONS;
  return server;
}
