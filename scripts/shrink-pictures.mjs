/**
 * The last step after an export from Blender: encodes the pictures inside the models once more, for the way to the player.
 *
 *   node scripts/shrink-pictures.mjs                 every model below public/assets that has not been through it
 *   node scripts/shrink-pictures.mjs env/arch.glb    only this one
 *
 * The exporters write WebP of quality 90. At the distance of the camera a picture is drawn at a half to a quarter of its
 * size, and there the qualities below differ from 90 by less than one step in a hundred. A model that has been through it
 * says so in asset.extras.pictures, because every pass costs a little. Needs cwebp (brew install webp).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../public/assets/', import.meta.url));
/** The walls and props fill the picture but are never looked at; bodies are. */
const qualityOf = (file) => (file.startsWith('env/') ? 78 : 82);
const even = (b) => Buffer.concat([b, Buffer.alloc(-b.length & 3)]);

const work = mkdtempSync(join(tmpdir(), 'mourngate-pictures-'));
function encode(bytes, quality) {
  const [from, to] = [join(work, 'in.webp'), join(work, 'out.webp')];
  writeFileSync(from, bytes);
  const run = spawnSync('cwebp', ['-quiet', '-q', String(quality), '-alpha_q', '100', '-m', '6', '-sharp_yuv', '-metadata', 'none', from, '-o', to], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`cwebp: ${run.error?.message ?? run.stderr}`);
  const now = readFileSync(to);
  return now.length < bytes.length ? now : bytes;
}

const wanted = process.argv.slice(2);
const files = wanted.length ? wanted : readdirSync(ROOT, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.glb')).sort();
try {
  for (const file of files) {
    const glb = readFileSync(join(ROOT, file));
    const size = glb.readUInt32LE(12);
    const json = JSON.parse(glb.subarray(20, 20 + size));
    if (!json.images?.length || json.asset.extras?.pictures) continue;
    const quality = qualityOf(file);
    const bin = glb.subarray(28 + size);
    const pictures = new Set(json.images.map((i) => i.bufferView));
    let end = 0;
    const chunks = json.bufferViews.map((v, i) => {
      const old = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
      const now = pictures.has(i) ? encode(old, quality) : old;
      Object.assign(v, { byteOffset: end, byteLength: now.length });
      const chunk = even(now);
      end += chunk.length;
      return chunk;
    });
    json.buffers = [{ byteLength: end }];
    json.asset.extras = { ...json.asset.extras, pictures: quality };
    const text = Buffer.from(JSON.stringify(json));
    const head = Buffer.concat([text, Buffer.alloc(-text.length & 3, ' ')]);
    const out = Buffer.alloc(28 + head.length + end);
    out.write('glTF');
    [2, out.length, head.length].forEach((v, i) => out.writeUInt32LE(v, 4 + i * 4));
    out.write('JSON', 16);
    head.copy(out, 20);
    out.writeUInt32LE(end, 20 + head.length);
    out.write('BIN\0', 24 + head.length, 'latin1');
    Buffer.concat(chunks).copy(out, 28 + head.length);
    writeFileSync(join(ROOT, file), out);
    console.log(`${file}: ${(glb.length / 1e6).toFixed(2)} -> ${(out.length / 1e6).toFixed(2)} MB`);
  }
} finally {
  rmSync(work, { recursive: true });
}
