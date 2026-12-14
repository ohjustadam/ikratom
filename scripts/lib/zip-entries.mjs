/**
 * Read the files of a zip held in memory, with nothing but node:zlib.
 *
 * sync-legiscan-datasets.mjs unzipped LegiScan datasets with yauzl, which was
 * never in package.json: it arrived with another package and left with it, so
 * the script died with "Cannot find module 'yauzl'" (found 2026-12-14). This
 * reads stored (0) and deflated (8) entries, zip64 sizes and offsets included,
 * and does not check CRCs.
 */
import { inflateRawSync } from "node:zlib";

const EOCD = 0x06054b50;
const EOCD64 = 0x06064b50;
const EOCD64_LOCATOR = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

/** @param {Buffer} buf */
function findEnd(buf) {
  const floor = Math.max(0, buf.length - 22 - MAX16);
  for (let i = buf.length - 22; i >= floor; i--) {
    if (buf.readUInt32LE(i) === EOCD) return i;
  }
  throw new Error("not a zip: no end-of-directory record");
}

/**
 * Every file in the zip whose name `want` accepts, decompressed.
 * @param {Buffer} buf
 * @param {(name: string) => boolean} [want]
 * @returns {{ name: string, data: Buffer }[]}
 */
export function zipEntries(buf, want = () => true) {
  const end = findEnd(buf);
  let count = buf.readUInt16LE(end + 10);
  let p = buf.readUInt32LE(end + 16);
  if ((count === MAX16 || p === MAX32) && end >= 20 && buf.readUInt32LE(end - 20) === EOCD64_LOCATOR) {
    const z = Number(buf.readBigUInt64LE(end - 12));
    if (buf.readUInt32LE(z) !== EOCD64) throw new Error("bad zip64 end-of-directory record");
    count = Number(buf.readBigUInt64LE(z + 32));
    p = Number(buf.readBigUInt64LE(z + 48));
  }

  /** @type {{ name: string, data: Buffer }[]} */
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== CENTRAL) throw new Error(`bad central directory entry at byte ${p}`);
    const method = buf.readUInt16LE(p + 10);
    let csize = buf.readUInt32LE(p + 20);
    let usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    let local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);

    // The zip64 extra field holds, in this order, whichever of the
    // uncompressed size, compressed size and local offset read 0xFFFFFFFF.
    let x = p + 46 + nameLen;
    const extraEnd = x + extraLen;
    while (x + 4 <= extraEnd) {
      const id = buf.readUInt16LE(x);
      const len = buf.readUInt16LE(x + 2);
      if (id === 0x0001) {
        let q = x + 4;
        if (usize === MAX32) { usize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (csize === MAX32) { csize = Number(buf.readBigUInt64LE(q)); q += 8; }
        if (local === MAX32) local = Number(buf.readBigUInt64LE(q));
      }
      x += 4 + len;
    }
    p = extraEnd + commentLen;
    if (name.endsWith("/") || !want(name)) continue;

    if (buf.readUInt32LE(local) !== LOCAL) throw new Error(`bad local header for ${name}`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    if (method === 0) out.push({ name, data: raw });
    else if (method === 8) out.push({ name, data: inflateRawSync(raw) });
    else throw new Error(`${name}: compression method ${method} is not supported`);
  }
  return out;
}
