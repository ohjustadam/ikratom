import { describe, expect, it } from "vitest";
import { deflateRawSync } from "node:zlib";
import { zipEntries } from "../scripts/lib/zip-entries.mjs";

type File = { name: string; text: string; method?: 0 | 8 };

/** A minimal zip writer for the test: no CRCs, which the reader never checks. */
function makeZip(files: File[], opts: { zip64?: boolean; comment?: string } = {}): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const plain = Buffer.from(f.text, "utf8");
    const method = f.method ?? 8;
    const data = method === 8 ? deflateRawSync(plain) : plain;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(plain.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);

    const extra = opts.zip64 ? Buffer.alloc(4 + 24) : Buffer.alloc(0);
    if (opts.zip64) {
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(plain.length), 4);
      extra.writeBigUInt64LE(BigInt(data.length), 12);
      extra.writeBigUInt64LE(BigInt(offset), 20);
    }
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(method, 10);
    cen.writeUInt32LE(opts.zip64 ? 0xffffffff : data.length, 20);
    cen.writeUInt32LE(opts.zip64 ? 0xffffffff : plain.length, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt16LE(extra.length, 30);
    cen.writeUInt32LE(opts.zip64 ? 0xffffffff : offset, 42);
    central.push(cen, name, extra);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(central);
  const tail: Buffer[] = [];
  if (opts.zip64) {
    const z = Buffer.alloc(56);
    z.writeUInt32LE(0x06064b50, 0);
    z.writeBigUInt64LE(BigInt(files.length), 32);
    z.writeBigUInt64LE(BigInt(cd.length), 40);
    z.writeBigUInt64LE(BigInt(offset), 48);
    const loc = Buffer.alloc(20);
    loc.writeUInt32LE(0x07064b50, 0);
    loc.writeBigUInt64LE(BigInt(offset + cd.length), 8);
    tail.push(z, loc);
  }
  const comment = Buffer.from(opts.comment ?? "", "utf8");
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(opts.zip64 ? 0xffff : files.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(opts.zip64 ? 0xffffffff : offset, 16);
  end.writeUInt16LE(comment.length, 20);
  return Buffer.concat([...parts, cd, ...tail, end, comment]);
}

const FILES: File[] = [
  { name: "NJ/2026-2027_222nd/", text: "", method: 0 },
  { name: "NJ/2026-2027_222nd/bill/S2271.json", text: JSON.stringify({ bill: { bill_number: "S2271" } }) },
  { name: "NJ/2026-2027_222nd/bill/A1203.json", text: JSON.stringify({ bill: { bill_number: "A1203" } }), method: 0 },
  { name: "NJ/2026-2027_222nd/people/1.json", text: "{}" },
];
const billFile = (n: string) => /\/bill\/[^/]+\.json$/i.test(n);

describe("zipEntries: reading a LegiScan dataset without yauzl", () => {
  it("returns stored and deflated files, skips folders and what the filter refuses", () => {
    const got = zipEntries(makeZip(FILES, { comment: "LegiScan" }), billFile);
    expect(got.map((e) => e.name)).toEqual(["NJ/2026-2027_222nd/bill/S2271.json", "NJ/2026-2027_222nd/bill/A1203.json"]);
    expect(got.map((e) => JSON.parse(e.data.toString("utf8")).bill.bill_number)).toEqual(["S2271", "A1203"]);
  });

  it("follows zip64 records for the count, sizes and offsets", () => {
    const got = zipEntries(makeZip(FILES, { zip64: true }), billFile);
    expect(got.map((e) => JSON.parse(e.data.toString("utf8")).bill.bill_number)).toEqual(["S2271", "A1203"]);
  });

  it("with no filter returns every file", () => {
    expect(zipEntries(makeZip(FILES))).toHaveLength(3);
  });

  it("refuses a buffer that is not a zip", () => {
    expect(() => zipEntries(Buffer.from("not a zip at all, just some bytes"))).toThrow(/not a zip/);
  });
});
