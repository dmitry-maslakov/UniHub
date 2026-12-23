import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { constants, inflateSync } from 'node:zlib';

// A blob's size, as its pack says, without inflating it: a clone's tree
// may hold a blob of gigabytes that packs into a few bytes (zeros), and
// isomorphic-git reads a packed object whole into memory. The pack's index
// (version 2) gives each object's offset; an object's header there gives
// its type and size, and a delta's first bytes the size it makes.

const OFS_DELTA = 6;
const REF_DELTA = 7;

// a varint as the pack's object header has it: the type's 3 bits and 4 of
// the size, then 7 a byte
function header(pack: Buffer, at: number) {
  let byte = pack[at++];
  const type = (byte >> 4) & 7;
  let size = byte & 15;
  let shift = 4;
  while (byte & 128) {
    byte = pack[at++];
    size += (byte & 127) * 2 ** shift;
    shift += 7;
  }
  return { type, size, at };
}

// a delta's sizes: its base's, then the result's, 7 bits a byte
function deltaResult(data: Buffer) {
  let at = 0;
  const varint = () => {
    let value = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = data[at++];
      if (byte === undefined) throw new Error('a delta cut short');
      value += (byte & 127) * 2 ** shift;
      shift += 7;
    } while (byte & 128);
    return value;
  };
  varint();
  return varint();
}

// the start of a zlib stream, as much as its first bytes make
const startOf = (pack: Buffer, at: number) =>
  inflateSync(pack.subarray(at, at + 256), {
    finishFlush: constants.Z_SYNC_FLUSH,
  });

// every packed object's size, by its oid: a delta's the size it makes
export async function packedSizes(gitdir: string) {
  const sizes = new Map<string, number>();
  const dir = join(gitdir, 'objects', 'pack');
  for (const name of await readdir(dir)) {
    if (!name.endsWith('.idx')) continue;
    const idx = await readFile(join(dir, name));
    const pack = await readFile(join(dir, name.replace(/\.idx$/, '.pack')));
    if (idx.readUInt32BE(0) !== 0xff744f63 || idx.readUInt32BE(4) !== 2)
      throw new Error('a pack index of another version');
    const count = idx.readUInt32BE(8 + 255 * 4);
    // isomorphic-git leaves an object it can't inflate out of the index
    if (count !== pack.readUInt32BE(8))
      throw new Error('the repository could not be read whole');
    const oids = 8 + 256 * 4;
    const offsets = oids + count * 20 + count * 4;
    const large = offsets + count * 4;
    for (let i = 0; i < count; i++) {
      const oid = idx.toString('hex', oids + i * 20, oids + i * 20 + 20);
      let offset = idx.readUInt32BE(offsets + i * 4);
      if (offset & 0x80000000)
        offset = Number(idx.readBigUInt64BE(large + (offset & 0x7fffffff) * 8));
      let { type, size, at } = header(pack, offset);
      if (type === OFS_DELTA) {
        while (pack[at++] & 128);
        size = deltaResult(startOf(pack, at));
      } else if (type === REF_DELTA) {
        size = deltaResult(startOf(pack, at + 20));
      }
      sizes.set(oid, size);
    }
  }
  return sizes;
}
