// What a portal asks of the files of a game, and what keeps a build from running in a folder on somebody else's server.
// Read on 2027-01-02; docs/portals.md says where.
import { dirname, join } from 'node:path/posix';

const MB = 1e6;
/** `files` and `path` are counts, `one` and `total` bytes; `never` are addresses that may not stand in the build. */
export const PORTALS = {
  itch: {
    files: 1000, path: 240, one: 200 * MB, total: 500 * MB,
    never: [[/mourngate\.alandev\.io\.vn/i, 'our own site']],
  },
  // Without their SDK they take the whole build for the first load, so 50 MB is the limit for everything.
  crazygames: {
    files: 1500, path: 240, one: 50 * MB, total: 50 * MB,
    // The page of the source code shows the way to our site, and a link to a game that can be played elsewhere is forbidden.
    never: [[/mourngate\.alandev\.io\.vn/i, 'our own site'], [/github\.com\/nguyenbinhanltv/i, 'our source code, which leads to our own site']],
  },
};

const isText = (name) => /\.(?:html|js|css|json|txt)$/.test(name);
/** Inside the page there are whole pictures as data:, and the empty address of a link that loads it again. */
const isOutside = (url) => /^(?:data:|blob:|#)/.test(url) || url === '';
const matches = (text, pattern) => [...text.matchAll(pattern)].map((m) => m[1] ?? m[2]);

/** Everything in this build that `portal` would refuse or that would not load there, in plain sentences. `files`: names with / and their bytes. */
export function faults(portal, files) {
  const rule = PORTALS[portal];
  const out = [];
  const names = [...files.keys()];
  const sizes = [...files.values()].map((b) => b.length);
  const total = sizes.reduce((a, b) => a + b, 0);
  const mb = (bytes) => `${(bytes / MB).toFixed(1)} MB`;
  if (names.length > rule.files) out.push(`${names.length} files, and ${portal} takes ${rule.files}`);
  if (total > rule.total) out.push(`${mb(total)} in all, and ${portal} takes ${mb(rule.total)}`);
  names.forEach((name, i) => {
    if (sizes[i] > rule.one) out.push(`${name} has ${mb(sizes[i])}, and ${portal} takes ${mb(rule.one)} for one file`);
    if (name.length > rule.path) out.push(`${name} is a name of ${name.length} characters, and ${portal} takes ${rule.path}`);
    if (!/^[\w./-]+$/.test(name) || /(?:^|\/)\./.test(name)) out.push(`${name} is no name that every server keeps as it is`);
  });
  const low = new Map();
  for (const name of names) {
    const other = low.get(name.toLowerCase());
    if (other) out.push(`${other} and ${name} are one file where large and small letters count the same`);
    low.set(name.toLowerCase(), name);
  }

  /** `url` as it stands in `from` has to lead to a file of the build, letter by letter: this computer does not care about large and small ones, the servers do. */
  const lead = (from, url, base = dirname(from)) => {
    if (isOutside(url)) return;
    if (/^(?:[a-z]+:)?\/\//i.test(url)) return out.push(`${from} loads ${url} from another server`);
    if (url.startsWith('/')) return out.push(`${from} asks for ${url}, which begins at the root of the server`);
    const name = join(base, url.replace(/[?#].*/, ''));
    if (!files.has(name)) out.push(`${from} asks for ${url}, and there is no ${name}`);
  };
  if (!files.has('index.html')) return [...out, 'there is no index.html beside the folders'];
  const html = files.get('index.html').toString('utf8');
  for (const url of matches(html, /\s(?:src|href)=(?:"([^"]*)"|'([^']*)')/g)) lead('index.html', url);
  const table = /id="asset-table"[^>]*>([^<]*)</.exec(html);
  if (!table) out.push('index.html has no table of the asset names');
  else for (const name of Object.values(JSON.parse(table[1]))) lead('index.html', `./assets/${name}`);
  for (const [name, bytes] of files) {
    if (!isText(name)) continue;
    const text = bytes.toString('utf8');
    for (const [pattern, what] of rule.never) if (pattern.test(text)) out.push(`${name} has the address of ${what}`);
    // A drawing inside a style sheet names its own parts with url(): the quotes say where it ends.
    if (name.endsWith('.css')) for (const url of matches(text.replace(/url\((["'])data:.*?\1\)/gs, ''), /url\(["']?([^"')]+)/g)) lead(name, url);
    if (!name.endsWith('.js')) continue;
    // Also the address of a server of ours, such as /api/word: on a portal somebody else would get what is sent there.
    for (const url of matches(text, /["'`](\/\w[\w./-]*)["'`]/g)) lead(name, url);
    // Parts of the program that it loads later: beside this one, or named from the page.
    for (const url of matches(text, /["'`](\.\/[\w./-]+\.(?:js|css))["'`]|new URL\(["'`]([\w./-]+)["'`], ?import\.meta\.url/g)) lead(name, url);
    for (const url of matches(text, /["'`](assets\/[\w./-]+\.(?:js|css))["'`]/g)) lead(name, url, '.');
  }
  return out;
}
