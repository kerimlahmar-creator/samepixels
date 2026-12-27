/** Reads TTF, OTF, WOFF and WOFF2 files into their tables, and writes tables back as a TTF or OTF file. */
import { inflateSync } from "node:zlib";
import { padded, tagAt } from "./bytes";
import { readWoff2 } from "./woff2";

export interface Font {
  /** The first four bytes of a TTF or OTF file, which say what kind of outlines it has. */
  flavor: number;
  tables: Record<string, Buffer>;
}

const WOFF = 0x774f4646;
const WOFF2 = 0x774f4632;
const TRUETYPE = 0x00010000;
const APPLE_TRUETYPE = 0x74727565;
const OPENTYPE_CFF = 0x4f54544f;

export function readFont(file: Buffer): Font {
  if (file.length < 12) throw new Error("this is not a font file");
  const kind = file.readUInt32BE(0);
  if (kind === WOFF2) return readWoff2(file);
  if (kind === WOFF) return readWoff(file);
  if (kind === TRUETYPE || kind === APPLE_TRUETYPE || kind === OPENTYPE_CFF) return readPlain(file);
  throw new Error("this is not a TTF, OTF, WOFF or WOFF2 file");
}

function readPlain(file: Buffer): Font {
  const tables: Font["tables"] = {};
  for (let i = 0; i < file.readUInt16BE(4); i++) {
    const entry = 12 + 16 * i;
    tables[tagAt(file, entry)] = slice(file, file.readUInt32BE(entry + 8), file.readUInt32BE(entry + 12));
  }
  return { flavor: file.readUInt32BE(0), tables };
}

function readWoff(file: Buffer): Font {
  const tables: Font["tables"] = {};
  for (let i = 0; i < file.readUInt16BE(12); i++) {
    const entry = 44 + 20 * i;
    const [at, packed, length] = [4, 8, 12].map((field) => file.readUInt32BE(entry + field)) as [number, number, number];
    const data = slice(file, at, packed);
    tables[tagAt(file, entry)] = packed < length ? inflateSync(data, { maxOutputLength: length }) : data;
  }
  return { flavor: file.readUInt32BE(4), tables };
}

function slice(file: Buffer, at: number, length: number): Buffer {
  if (at + length > file.length) throw new Error("the font file ends too early");
  return file.subarray(at, at + length);
}

export function writeFont({ flavor, tables }: Font): Buffer {
  const head = Buffer.from(tables["head"]!);
  head.writeUInt32BE(0, 8);
  const entries = Object.entries({ ...tables, head }).sort(([a], [b]) => (a < b ? -1 : 1));

  const count = entries.length;
  const power = 2 ** Math.floor(Math.log2(count));
  const directory = Buffer.alloc(12 + 16 * count);
  directory.writeUInt32BE(flavor, 0);
  directory.writeUInt16BE(count, 4);
  directory.writeUInt16BE(power * 16, 6);
  directory.writeUInt16BE(Math.log2(power), 8);
  directory.writeUInt16BE((count - power) * 16, 10);

  let at = directory.length;
  let headAt = 0;
  entries.forEach(([name, data], i) => {
    const entry = 12 + 16 * i;
    directory.write(name.padEnd(4), entry, "latin1");
    directory.writeUInt32BE(checksum(data), entry + 4);
    directory.writeUInt32BE(at, entry + 8);
    directory.writeUInt32BE(data.length, entry + 12);
    if (name === "head") headAt = at;
    at += padded(data).length;
  });

  const file = Buffer.concat([directory, ...entries.map(([, data]) => padded(data))]);
  file.writeUInt32BE((0xb1b0afba - checksum(file)) >>> 0, headAt + 8);
  return file;
}

function checksum(data: Buffer): number {
  const whole = padded(data);
  let sum = 0;
  for (let i = 0; i < whole.length; i += 4) sum = (sum + whole.readUInt32BE(i)) >>> 0;
  return sum;
}
