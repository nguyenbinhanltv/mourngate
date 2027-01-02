// Writes a zip. The same files give the same bytes on every day, so two builds of one source can be compared.
import { crc32, deflateRawSync } from 'node:zlib';

/** 1 January 1980, the first day that a zip knows. */
const DAY = 0x21;
/** Names are UTF-8. */
const UTF8 = 0x800;
const STORED = 0;
const DEFLATED = 8;
/** Made on a system with Unix rights, a plain file that everybody may read: some servers unpack with these. */
const UNIX = 3 << 8 | 20;
const PLAIN_FILE = 0o100644 << 16 >>> 0;

/** `files` is a list of [name, bytes], names with / between folders. Sounds and pictures are stored as they are: they do not get smaller. */
export function zip(files) {
  const parts = [];
  const list = [];
  let at = 0;
  const put = (...buffers) => { for (const b of buffers) { parts.push(b); at += b.length; } };
  for (const [path, bytes] of files) {
    const name = Buffer.from(path);
    const small = deflateRawSync(bytes, { level: 9 });
    const body = small.length < bytes.length ? small : bytes;
    // What the entry and the list at the end say alike: version, flags, method, time, day, checksum, both sizes, length of the name.
    const facts = Buffer.alloc(26);
    facts.writeUInt16LE(20, 0);
    facts.writeUInt16LE(UTF8, 2);
    facts.writeUInt16LE(body === small ? DEFLATED : STORED, 4);
    facts.writeUInt16LE(DAY, 8);
    facts.writeUInt32LE(crc32(bytes), 10);
    facts.writeUInt32LE(body.length, 14);
    facts.writeUInt32LE(bytes.length, 18);
    facts.writeUInt16LE(name.length, 22);
    const head = Buffer.alloc(6);
    head.write('PK\x01\x02', 'latin1');
    head.writeUInt16LE(UNIX, 4);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(PLAIN_FILE, 6);
    tail.writeUInt32LE(at, 10);
    list.push(head, facts, tail, name);
    put(Buffer.from('PK\x03\x04', 'latin1'), facts, name, body);
  }
  const from = at;
  put(...list);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 'latin1');
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(at - from, 12);
  end.writeUInt32LE(from, 16);
  put(end);
  return Buffer.concat(parts);
}
