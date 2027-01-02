// Makes the copy of the game for the page of a portal: node scripts/portal.mjs itch|crazygames
// Builds dist-<portal>/, holds it against the rules in portal-rules.mjs and packs it into dist-<portal>.zip, ready to upload.
// Exits 1, and writes no zip, when a rule is broken. Nothing leaves this computer: docs/portals.md has the steps that come after.
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { build } from 'vite';
import { faults, PORTALS } from './portal-rules.mjs';
import { zip } from './zip.mjs';

const portal = process.argv[2];
if (!Object.hasOwn(PORTALS, portal ?? '')) { console.error(`usage: node scripts/portal.mjs ${Object.keys(PORTALS).join('|')}`); process.exit(64); }

const dir = `dist-${portal}`;
const archive = `${dir}.zip`;
rmSync(archive, { force: true });
// Every address relative to the page or to the file it stands in: nobody knows the folder that a portal puts this into.
await build({ mode: portal, base: './', logLevel: 'warn', build: { outDir: dir, emptyOutDir: true } });

const files = new Map();
for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
  if (!f.isFile()) continue;
  const path = join(f.parentPath, f.name);
  // What the Finder leaves in public/ goes along with the copy.
  if (f.name === '.DS_Store') rmSync(path);
  else files.set(path.slice(dir.length + 1).split(sep).join('/'), readFileSync(path));
}
const found = faults(portal, files);
for (const fault of found) console.error(`FAIL ${fault}`);
if (found.length) process.exit(1);

const packed = zip([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(archive, packed);
const total = [...files.values()].reduce((sum, b) => sum + b.length, 0);
console.log(`${dir}: ${files.size} files, ${(total / 1e6).toFixed(1)} MB, every rule of ${portal} holds\n${archive}: ${(packed.length / 1e6).toFixed(1)} MB`);
