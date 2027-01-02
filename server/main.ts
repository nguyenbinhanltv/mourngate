import type { AddressInfo } from 'node:net';
import { Limits } from './limits.ts';
import { codeOf, createService } from './service.ts';
import { HOUR, Store } from './store.ts';

/**
 * node server/main.ts: the service that takes messages and counts of players. PORT is where it listens, DATA the folder
 * it keeps them in. What is in there is read with server/read.ts; docs/deployment.md, section 8, has the whole story.
 */
const port = Number(process.env.PORT ?? 8080);
const folder = process.env.DATA ?? '/data';
const log = (line: string): void => console.log(`${new Date().toISOString()} ${line}`);

// Nobody but this user reads what is written from here on.
process.umask(0o077);
const store = new Store(folder, Date.now);
const server = createService({ store, limits: new Limits(Date.now), now: Date.now, log });

// Old messages go on their day, also when no new one comes.
setInterval(() => {
  try {
    store.tidy();
  } catch (e) {
    log(`could not clear out: ${codeOf(e)}`);
  }
}, HOUR).unref();

/** Milliseconds for requests that are still running when the service has to go. Nobody else watches for slow ones from then on. */
const LAST_ANSWERS = 2000;
const stop = (): void => {
  server.close(() => {
    store.close();
    log('stopped');
    process.exit(0);
  });
  server.closeIdleConnections();
  setTimeout(() => server.closeAllConnections(), LAST_ANSWERS).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
server.on('error', (e) => {
  log(`cannot listen: ${codeOf(e)}`);
  process.exit(1);
});
server.listen(port, () => log(`listening on ${(server.address() as AddressInfo).port}`));
