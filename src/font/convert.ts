/**
 * Turns an ordinary font into one that Chromium draws the same way on macOS, Windows and Linux.
 *
 * Chromium leaves it to the system to draw letters, and every system smooths, darkens and rounds them in its own way. The one
 * kind of letter it draws itself is a color glyph, the kind that emoji are made of. So every glyph becomes one, in the color of
 * the text. Spaces too, because Windows rounds the width of every other glyph to whole pixels.
 *
 * That leaves a few measurements that Chromium looks up differently on each system. They decide how large "1ex" is, where
 * "vertical-align: middle" puts an icon and how wide a text box is. The font gets numbers that lead to the same answer everywhere.
 */
import { tagAt, u16, u32 } from "./bytes";
import { type CharacterMap, readCharacterMap, writeCharacterMap } from "./cmap";
import { colorTables } from "./colr";
import { type Font, readFont, writeFont } from "./file";
import { addFirstRule, replaceGlyph } from "./gsub";
import { markName } from "./name";

/** Instructions for fitting letters to whole pixels. Color glyphs don't use them. */
const HINTING = ["cvt ", "cvar", "fpgm", "prep", "gasp", "hdmx", "LTSH", "VDMX"];
/** A signature that no longer holds once the font has changed. */
const SIGNATURE = "DSIG";
const COLOR = ["COLR", "CBDT", "sbix", "SVG "];

const SPACE = 0x20;
const NARROW_SPACE = 0x202f;
const LETTER_X = 0x78;

/** Returns undefined for a font that is made of color glyphs already, such as an emoji font. */
export function convertFont(file: Buffer): Buffer | undefined {
  const font = readFont(file);
  if (COLOR.some((name) => font.tables[name])) return undefined;
  return writeFont(paintEveryGlyph(font));
}

export function paintEveryGlyph({ flavor, tables: old }: Font): Font {
  for (const name of ["OS/2", "cmap", "head", "hhea", "hmtx", "maxp", "post"]) {
    if (!old[name]) throw new Error(`the font has no "${name}" table`);
  }
  const tables: Font["tables"] = { ...old, ...colorTables(old["maxp"]!.readUInt16BE(4)) };
  for (const name of [...HINTING, SIGNATURE]) delete tables[name];
  for (const name of ["OS/2", "head", "hhea", "maxp"]) tables[name] = Buffer.from(tables[name]!);
  if (tables["name"]) tables["name"] = markName(tables["name"]);

  evenOutWidestLetter(tables);

  const characters = readCharacterMap(tables["cmap"]!);
  if (characters) {
    // Chromium on macOS writes times like "9:30 AM" with a narrow space, and the others with an ordinary one.
    const space = characters.glyphs.get(SPACE);
    if (space !== undefined) characters.glyphs.set(NARROW_SPACE, space);
    evenOutLetterX(tables, characters);
    tables["cmap"] = writeCharacterMap(characters);
  }
  return { flavor, tables };
}

/** The width of the widest letter decides how wide a text box is. macOS always uses the ascent for it, so the font says so too. */
function evenOutWidestLetter(tables: Font["tables"]): void {
  const [os2, head, hhea] = [tables["OS/2"]!, tables["head"]!, tables["hhea"]!];
  const usesTypoMetrics = (os2.readUInt16BE(62) & 128) !== 0;
  const typoAscent = os2.readInt16BE(68);
  const ascent = Math.max(1, usesTypoMetrics ? typoAscent : hhea.readInt16BE(4) || typoAscent);
  hhea.writeUInt16BE(ascent, 10); // the widest letter, for Windows
  head.writeInt16BE(0, 36); // the left and right edges of the largest letter, for Linux
  head.writeInt16BE(ascent, 40);
}

/**
 * For the height and width of a typical letter, macOS measures the "x", while the others read two numbers from the font. So "x"
 * becomes a box with exactly those two numbers. Nobody ever sees the box: a rule puts the real x in its place before anything
 * is drawn.
 */
function evenOutLetterX(tables: Font["tables"], characters: CharacterMap): void {
  const os2 = tables["OS/2"]!;
  const x = characters.glyphs.get(LETTER_X);
  const width = os2.readInt16BE(2);
  const height = os2.readUInt16BE(0) >= 2 ? os2.readInt16BE(86) : 0;
  if (x === undefined) return;

  const box = tables["maxp"]!.readUInt16BE(4);
  const rules = tables["glyf"] && height > 0 && width > 0 && box < 0xffff ? addFirstRule(tables["GSUB"], replaceGlyph(box, x)) : undefined;
  if (!rules) {
    // There is no simple way to add a box to this font, so the number at least becomes what macOS would measure.
    os2.writeInt16BE(widthOf(tables, x), 2);
    return;
  }
  tables["GSUB"] = rules;
  characters.glyphs.set(LETTER_X, box);
  addBox(tables, width, height);
}

function widthOf(tables: Font["tables"], glyph: number): number {
  const wideCount = tables["hhea"]!.readUInt16BE(34);
  return tables["hmtx"]!.readUInt16BE(4 * Math.min(glyph, wideCount - 1));
}

/** Adds a glyph to the end of the font, which means that every table with something for each glyph grows by one. */
function addBox(tables: Font["tables"], width: number, height: number): void {
  const count = tables["maxp"]!.readUInt16BE(4);
  tables["maxp"]!.writeUInt16BE(count + 1, 4);

  const [glyf, loca] = [tables["glyf"]!, tables["loca"]!];
  const isLong = tables["head"]!.readInt16BE(50) === 1;
  const starts = Array.from({ length: count + 1 }, (_, i) => (isLong ? loca.readUInt32BE(4 * i) : 2 * loca.readUInt16BE(2 * i)));
  const outline = Buffer.concat([
    u16(1, 0, 0, width, height, 3, 0), // one contour, its box, its last point, no instructions
    Buffer.from([1, 1, 1, 1]), // four corners
    u16(0, 0, width, 0),
    u16(0, height, 0, -height),
    u16(0),
  ]);
  const end = (starts[count]! + 3) & ~3;
  tables["glyf"] = Buffer.concat([glyf.subarray(0, starts[count]), Buffer.alloc(end - starts[count]!), outline]);
  tables["loca"] = u32(...starts.slice(0, count), end, end + outline.length);
  tables["head"]!.writeInt16BE(1, 50);

  const hmtx = tables["hmtx"]!;
  const wideCount = tables["hhea"]!.readUInt16BE(34);
  const leftEdge = (glyph: number) => hmtx.readInt16BE(glyph < wideCount ? 4 * glyph + 2 : 4 * wideCount + 2 * (glyph - wideCount));
  const widths = Array.from({ length: count }, (_, glyph) => [widthOf(tables, glyph), leftEdge(glyph)]);
  tables["hmtx"] = u16(...widths.flat(), width, 0);
  tables["hhea"]!.writeUInt16BE(count + 1, 34);
  if (tables["vmtx"]) tables["vmtx"] = Buffer.concat([tables["vmtx"], u16(0)]);

  // Version 3 of this table has no names for glyphs, so it doesn't need one for the box.
  const post = Buffer.alloc(32);
  tables["post"]!.copy(post, 0, 0, 32);
  post.writeUInt32BE(0x30000, 0);
  tables["post"] = post;

  keepBoxStill(tables, count);
}

/** In a variable font, letters change with the weight. The box and the two numbers must not. */
function keepBoxStill(tables: Font["tables"], count: number): void {
  const outlines = tables["gvar"];
  if (outlines) {
    const entry = outlines.readUInt16BE(14) & 1 ? 4 : 2;
    const end = 20 + entry * (count + 1);
    const header = Buffer.from(outlines.subarray(0, 20));
    header.writeUInt32BE(outlines.readUInt32BE(8) + entry, 8);
    header.writeUInt16BE(count + 1, 12);
    header.writeUInt32BE(outlines.readUInt32BE(16) + entry, 16);
    tables["gvar"] = Buffer.concat([header, outlines.subarray(20, end), outlines.subarray(end - entry, end), outlines.subarray(end)]);
  }

  const widths = tables["HVAR"];
  if (widths) {
    const entries = Array.from({ length: count }, (_, glyph) => widthEntry(widths, glyph));
    const list = Buffer.concat([Buffer.from([0, 0x3f]), u16(count + 1), u32(...entries, 0xffffffff)]);
    const start = (widths.length + 3) & ~3;
    tables["HVAR"] = Buffer.concat([widths, Buffer.alloc(start - widths.length), list]);
    tables["HVAR"].writeUInt32BE(start, 8);
  }

  const measurements = tables["MVAR"];
  if (measurements) {
    const copy = (tables["MVAR"] = Buffer.from(measurements));
    const size = copy.readUInt16BE(6);
    for (let i = 0; i < copy.readUInt16BE(8); i++) {
      // A name that means nothing switches off the entry that would change the height of the x.
      if (tagAt(copy, 12 + size * i) === "xhgt") copy.write("xhgz", 12 + size * i, "latin1");
    }
  }
}

/** Which entry of the font's list of width changes belongs to a glyph. */
function widthEntry(hvar: Buffer, glyph: number): number {
  const map = hvar.readUInt32BE(8);
  if (!map) return glyph;
  const isLong = hvar.readUInt8(map) === 1;
  const format = hvar.readUInt8(map + 1);
  const count = isLong ? hvar.readUInt32BE(map + 2) : hvar.readUInt16BE(map + 2);
  const size = ((format >> 4) & 3) + 1;
  const innerBits = (format & 15) + 1;
  const value = hvar.readUIntBE(map + (isLong ? 6 : 4) + size * Math.min(glyph, count - 1), size);
  const outer = Math.floor(value / 2 ** innerBits);
  return outer * 65536 + (value % 2 ** innerBits);
}
