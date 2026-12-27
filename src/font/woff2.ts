/**
 * Reads WOFF2, the format nearly every web font comes in: https://www.w3.org/TR/WOFF2/
 * Node unpacks the brotli. What is left to do is to put the glyph tables, which WOFF2 rearranges, back together.
 */
import { brotliDecompressSync } from "node:zlib";
import { padded, Reader, tagAt, u16, u32 } from "./bytes";
import type { Font } from "./file";

// The numbers that WOFF2 uses in place of table names, in the order of the standard.
const TABLES = (
  "cmap head hhea hmtx maxp name OS/2 post cvt- fpgm glyf loca prep CFF- VORG EBDT EBLC gasp hdmx kern LTSH PCLT VDMX " +
  "vhea vmtx BASE GDEF GPOS GSUB EBSC JSTF MATH CBDT CBLC COLR CPAL SVG- sbix acnt avar bdat bloc bsln cvar fdsc feat " +
  "fmtx fvar gvar hsty just lcar mort morx opbd prop trak Zapf Silf Glat Gloc Feat Sill"
)
  .split(" ")
  .map((name) => name.replace("-", " "));

const MOST_BYTES = 256 * 1024 * 1024;

export function readWoff2(file: Buffer): Font {
  const reader = new Reader(file, 4);
  const flavor = reader.u32();
  reader.u32(); // length of the file
  const count = reader.u16();
  reader.u16(); // reserved
  reader.u32(); // length once unpacked
  const packedLength = reader.u32();
  reader.at = 48;
  if (tagAt(u32(flavor), 0) === "ttcf") throw new Error("font collections are not supported");

  const directory = Array.from({ length: count }, () => {
    const flags = reader.u8();
    const known = flags & 63;
    const name = known === 63 ? reader.take(4).toString("latin1") : TABLES[known]!;
    const length = base128(reader);
    const version = flags >> 6;
    const rearranged = name === "glyf" || name === "loca" ? version === 0 : version !== 0;
    return { name, rearranged, length: rearranged ? base128(reader) : length };
  });

  const data = new Reader(brotliDecompressSync(reader.take(packedLength), { maxOutputLength: MOST_BYTES }));
  const tables: Font["tables"] = {};
  for (const { name, length } of directory) tables[name] = data.take(length);

  const isRearranged = (name: string) => directory.some((entry) => entry.name === name && entry.rearranged);
  let leftEdges: Int16Array | undefined;
  if (isRearranged("glyf")) {
    const rebuilt = rebuildGlyphs(tables["glyf"]!);
    leftEdges = rebuilt.leftEdges;
    tables["glyf"] = rebuilt.glyf;
    tables["loca"] = rebuilt.loca;
    tables["head"] = Buffer.from(tables["head"]!);
    tables["head"].writeInt16BE(1, 50); // the rebuilt loca uses 32-bit offsets
  }
  if (isRearranged("hmtx")) {
    if (!leftEdges) throw new Error("the font's widths need glyphs that it doesn't have");
    tables["hmtx"] = rebuildWidths(tables["hmtx"]!, tables["maxp"]!.readUInt16BE(4), tables["hhea"]!.readUInt16BE(34), leftEdges);
  }
  return { flavor, tables };
}

/** A number in as many bytes as it needs, seven bits in each. */
function base128(reader: Reader): number {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = reader.u8();
    value = value * 128 + (byte & 127);
    if (!(byte & 128)) return value;
  }
  throw new Error("a length in the font file is broken");
}

/** A number that is nearly always small, in one to three bytes. */
function short255(reader: Reader): number {
  const byte = reader.u8();
  if (byte === 253) return reader.u16();
  if (byte === 254) return reader.u8() + 506;
  if (byte === 255) return reader.u8() + 253;
  return byte;
}

/** How far a point is from the one before it. The flag says how many bytes that takes and which way it goes. */
function step(flag: number, glyphs: Reader): [dx: number, dy: number] {
  const signed = (bit: number, value: number) => (bit & 1 ? value : -value);
  if (flag < 10) return [0, signed(flag, ((flag & 14) << 7) + glyphs.u8())];
  if (flag < 20) return [signed(flag, (((flag - 10) & 14) << 7) + glyphs.u8()), 0];
  if (flag < 84) {
    const base = flag - 20;
    const byte = glyphs.u8();
    return [signed(flag, 1 + (base & 48) + (byte >> 4)), signed(flag >> 1, 1 + ((base & 12) << 2) + (byte & 15))];
  }
  if (flag < 120) {
    const base = flag - 84;
    const x = 1 + (Math.floor(base / 12) << 8) + glyphs.u8();
    return [signed(flag, x), signed(flag >> 1, 1 + (((base % 12) >> 2) << 8) + glyphs.u8())];
  }
  if (flag < 124) {
    const [a, b, c] = [glyphs.u8(), glyphs.u8(), glyphs.u8()];
    return [signed(flag, (a << 4) + (b >> 4)), signed(flag >> 1, ((b & 15) << 8) + c)];
  }
  const x = glyphs.u16();
  return [signed(flag, x), signed(flag >> 1, glyphs.u16())];
}

function rebuildGlyphs(data: Buffer): { glyf: Buffer; loca: Buffer; leftEdges: Int16Array } {
  const reader = new Reader(data);
  reader.u16(); // reserved
  const hasOverlaps = (reader.u16() & 1) === 1;
  const count = reader.u16();
  reader.u16(); // the loca format of the original file
  const sizes = Array.from({ length: 7 }, () => reader.u32());
  const streams = sizes.map((size) => new Reader(reader.take(size)));
  const [contours, points, flags, glyphs, composites, boxes, instructions] = streams as [Reader, Reader, Reader, Reader, Reader, Reader, Reader];
  const overlaps = hasOverlaps ? reader.take((count + 7) >> 3) : undefined;
  const hasBox = boxes.take(((count + 31) >> 5) << 2);
  const isSet = (bits: Buffer | undefined, i: number) => bits !== undefined && (bits[i >> 3]! & (128 >> (i & 7))) !== 0;

  const pieces: Buffer[] = [];
  const offsets = [0];
  const leftEdges = new Int16Array(count);
  let at = 0;
  for (let i = 0; i < count; i++) {
    const contourCount = contours.i16();
    if (contourCount !== 0) {
      const glyph =
        contourCount < 0
          ? compositeGlyph(boxes.take(8), composites, glyphs, instructions)
          : simpleGlyph(contourCount, isSet(hasBox, i) ? boxes.take(8) : undefined, isSet(overlaps, i), points, flags, glyphs, instructions);
      leftEdges[i] = glyph.readInt16BE(2);
      const piece = padded(glyph);
      pieces.push(piece);
      at += piece.length;
    }
    offsets.push(at);
  }
  return { glyf: Buffer.concat(pieces), loca: u32(...offsets), leftEdges };
}

function compositeGlyph(box: Buffer, composites: Reader, glyphs: Reader, instructions: Reader): Buffer {
  const start = composites.at;
  let hasInstructions = false;
  for (let more = true; more; ) {
    const flags = composites.u16();
    composites.take(2); // the glyph it uses
    composites.take(flags & 1 ? 4 : 2); // where it goes
    if (flags & 8) composites.take(2); // one scale
    else if (flags & 64) composites.take(4); // two scales
    else if (flags & 128) composites.take(8); // a whole matrix
    hasInstructions ||= (flags & 256) !== 0;
    more = (flags & 32) !== 0;
  }
  const parts = [u16(-1), box, composites.data.subarray(start, composites.at)];
  if (hasInstructions) {
    const length = short255(glyphs);
    parts.push(u16(length), instructions.take(length));
  }
  return Buffer.concat(parts);
}

function simpleGlyph(
  contourCount: number,
  box: Buffer | undefined,
  overlaps: boolean,
  points: Reader,
  flags: Reader,
  glyphs: Reader,
  instructions: Reader,
): Buffer {
  const ends: number[] = [];
  let total = 0;
  for (let i = 0; i < contourCount; i++) {
    total += short255(points);
    ends.push(total - 1);
  }

  const outFlags: number[] = [];
  const outX: number[] = [];
  const outY: number[] = [];
  let [x, y, left, bottom, right, top] = [0, 0, Infinity, Infinity, -Infinity, -Infinity];
  const add = (delta: number, out: number[], shortBit: number, sameBit: number): number => {
    if (delta === 0) return sameBit;
    if (Math.abs(delta) < 256) {
      out.push(Math.abs(delta));
      return delta > 0 ? shortBit | sameBit : shortBit;
    }
    out.push((delta >> 8) & 255, delta & 255);
    return 0;
  };
  for (let i = 0; i < total; i++) {
    const flag = flags.u8();
    const [dx, dy] = step(flag & 127, glyphs);
    x += dx;
    y += dy;
    [left, bottom, right, top] = [Math.min(left, x), Math.min(bottom, y), Math.max(right, x), Math.max(top, y)];
    const onCurve = flag & 128 ? 0 : 1;
    outFlags.push(onCurve | (overlaps && i === 0 ? 64 : 0) | add(dx, outX, 2, 16) | add(dy, outY, 4, 32));
  }

  const length = short255(glyphs);
  return Buffer.concat([
    u16(contourCount),
    box ?? u16(left, bottom, right, top),
    u16(...ends, length),
    instructions.take(length),
    Buffer.from(outFlags),
    Buffer.from(outX),
    Buffer.from(outY),
  ]);
}

/** WOFF2 can leave out the left edges of glyphs, because they are in the glyphs' own boxes too. */
function rebuildWidths(data: Buffer, glyphCount: number, wideCount: number, leftEdges: Int16Array): Buffer {
  const reader = new Reader(data);
  const flags = reader.u8();
  const widths = Array.from({ length: wideCount }, () => reader.u16());
  const wide = widths.map((_, i) => (flags & 1 ? leftEdges[i]! : reader.i16()));
  const rest = Array.from({ length: glyphCount - wideCount }, (_, i) => (flags & 2 ? leftEdges[wideCount + i]! : reader.i16()));
  return u16(...widths.flatMap((width, i) => [width, wide[i]!]), ...rest);
}
