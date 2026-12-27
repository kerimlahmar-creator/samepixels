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
import { addVariations, type CharacterMap, readCharacterMap, writeCharacterMap } from "./cmap";
import { colorTables } from "./colr";
import { type Font, readFont, writeFont } from "./file";
import { addFirstRule, replaceGlyphs } from "./gsub";
import { isMarked, markName } from "./name";
import { heaviestOf, pinWeight } from "./weight";

/** Instructions for fitting letters to whole pixels. Color glyphs don't use them. */
const HINTING = ["cvt ", "cvar", "fpgm", "prep", "gasp", "hdmx", "LTSH", "VDMX"];
/** A signature that no longer holds once the font has changed. */
const SIGNATURE = "DSIG";
const COLOR = ["COLR", "CBDT", "sbix", "SVG "];

const SPACE = 0x20;
const NARROW_SPACE = 0x202f;
const LETTER_X = 0x78;
const EMOJI_SELECTOR = 0xfe0f;

/** How much thicker letters get if the browser has to make them bold, as a part of the font size. */
const BOLD = 1 / 30;
const BOLD_WEIGHT = 700;
/** From this weight on, browsers count a font as bold. */
const BOLD_ENOUGH = 600;
/** Chromium tries to make our bold versions even bolder. That does nothing to color glyphs, but the box for "x" grows by this much. */
const GROWTH = 1 / 64;

/** How bold a font is that has to become bold: what the page says, or "auto" if it doesn't say. */
export type Bold = number | "auto";

/** Returns undefined for a font that is made of color glyphs already, such as an emoji font. */
export function convertFont(file: Buffer, bold?: Bold): Buffer | undefined {
  const { flavor, tables } = readFont(file);
  const { COLR, head, name } = tables;
  if (COLR && head && bold !== undefined && isMarked(name)) {
    // One of ours, which comes back because a test has recorded it. That can still become bold.
    const same = { ...tables };
    return writeFont({ flavor, tables: { ...same, ...colorTables(COLR.readUInt32BE(34), thicknessFor(same, bold)) } });
  }
  if (COLOR.some((name) => tables[name])) return undefined;
  return writeFont(paintEveryGlyph({ flavor, tables }, bold));
}

/**
 * Prepares a font for being bold, and says how much thicker it has to get. A variable font is bold enough by itself, unless the page
 * says that it has one weight only.
 */
function thicknessFor(tables: Font["tables"], bold: Bold): number {
  const heaviest = heaviestOf(tables);
  const weight = bold === "auto" ? Math.min(heaviest ?? 400, BOLD_WEIGHT) : bold;
  if (heaviest !== undefined) pinWeight(tables, weight);
  return weight >= BOLD_ENOUGH ? 0 : tables["head"]!.readUInt16BE(18) * BOLD;
}

export function paintEveryGlyph({ flavor, tables: old }: Font, bold?: Bold): Font {
  for (const name of ["OS/2", "cmap", "head", "hhea", "hmtx", "maxp", "post"]) {
    if (!old[name]) throw new Error(`the font has no "${name}" table`);
  }
  const tables: Font["tables"] = { ...old };
  Object.assign(tables, colorTables(old["maxp"]!.readUInt16BE(4), bold === undefined ? 0 : thicknessFor(tables, bold)));
  for (const name of [...HINTING, SIGNATURE]) delete tables[name];
  for (const name of ["OS/2", "head", "hhea", "maxp"]) tables[name] = Buffer.from(tables[name]!);
  if (tables["name"]) tables["name"] = markName(tables["name"]);

  evenOutWidestLetter(tables);

  const characters = readCharacterMap(tables["cmap"]!);
  if (characters) {
    // Times like "9:30 AM" have an ordinary space on macOS, and a narrow one everywhere else.
    const space = characters.glyphs.get(SPACE);
    if (space !== undefined) characters.glyphs.set(NARROW_SPACE, space);
    addDecoys(tables, [decoyForX(tables, characters, bold !== undefined), decoyForEmoji(characters)]);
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

/** An extra glyph that nobody ever sees. The browser measures it or asks for it, and then a rule puts another glyph in its place. */
interface Decoy {
  width: number;
  height: number;
  becomes: number;
  use(glyph: number): void;
  /** Some fonts have no simple way to add a glyph. */
  doWithout?(): void;
}

/**
 * For the height and width of a typical letter, macOS measures the "x", while the others read two numbers from the font. So "x"
 * becomes a box with exactly those two numbers.
 */
function decoyForX(tables: Font["tables"], characters: CharacterMap, isBold: boolean): Decoy | undefined {
  const x = characters.glyphs.get(LETTER_X);
  if (x === undefined) return undefined;
  const os2 = tables["OS/2"]!;
  const width = os2.readInt16BE(2);
  const growth = isBold ? Math.round(tables["head"]!.readUInt16BE(18) * GROWTH) : 0;
  const height = os2.readUInt16BE(0) >= 2 ? os2.readInt16BE(86) - growth : 0;
  // Without a box, the width at least becomes what macOS would measure.
  const doWithout = () => void os2.writeInt16BE(widthOf(tables, x), 2);
  if (width > 0 && height > 0) return { width, height, becomes: x, use: (box) => characters.glyphs.set(LETTER_X, box), doWithout };
  doWithout();
  return undefined;
}

/**
 * Some characters are both a symbol and an emoji: "\u2764" is a black heart, and with an invisible character after it, a red one.
 * For the red one, Chromium takes the first font that has color glyphs, and that would now be any font with a black heart. So for
 * each of these pairs, the font offers a decoy that turns into "no such glyph". That sends Chromium on to the emoji font.
 */
function decoyForEmoji(characters: CharacterMap): Decoy | undefined {
  const isBoth = (character: number) => character > 0x7f && /\p{Emoji}/u.test(String.fromCodePoint(character));
  const both = [...characters.glyphs.keys()].filter(isBoth).sort((a, b) => a - b);
  if (!both.length) return undefined;
  return { width: 0, height: 0, becomes: 0, use: (glyph) => addVariations(characters, EMOJI_SELECTOR, both, glyph) };
}

function addDecoys(tables: Font["tables"], maybe: (Decoy | undefined)[]): void {
  const decoys = maybe.filter((decoy) => decoy !== undefined);
  if (!decoys.length) return;
  const first = tables["maxp"]!.readUInt16BE(4);
  const hasRoom = tables["glyf"] !== undefined && first + decoys.length <= 0xffff;
  const pairs = decoys.map(({ becomes }, i): [number, number] => [first + i, becomes]);
  const rules = hasRoom ? addFirstRule(tables["GSUB"], replaceGlyphs(pairs)) : undefined;
  if (!rules) return decoys.forEach((decoy) => decoy.doWithout?.());
  tables["GSUB"] = rules;
  addBoxes(tables, decoys);
  decoys.forEach((decoy, i) => decoy.use(first + i));
}

function widthOf(tables: Font["tables"], glyph: number): number {
  const wideCount = tables["hhea"]!.readUInt16BE(34);
  return tables["hmtx"]!.readUInt16BE(4 * Math.min(glyph, wideCount - 1));
}

/** Adds glyphs to the end of the font, which means that every table with something for each glyph grows. A box without a height is empty. */
function addBoxes(tables: Font["tables"], boxes: { width: number; height: number }[]): void {
  const count = tables["maxp"]!.readUInt16BE(4);
  tables["maxp"]!.writeUInt16BE(count + boxes.length, 4);

  const loca = tables["loca"]!;
  const isLong = tables["head"]!.readInt16BE(50) === 1;
  const starts = Array.from({ length: count + 1 }, (_, i) => (isLong ? loca.readUInt32BE(4 * i) : 2 * loca.readUInt16BE(2 * i)));
  let end = starts.pop()!;
  const outlines = [tables["glyf"]!.subarray(0, end)];
  const add = (data: Buffer) => {
    outlines.push(data);
    end += data.length;
  };
  const before = end;
  add(Buffer.alloc(-end & 3));
  // Empty glyphs at the end have to stay empty, or the browser refuses the font.
  for (let i = count - 1; i >= 0 && starts[i] === before; i--) starts[i] = end;
  for (const { width, height } of boxes) {
    starts.push(end);
    if (height) add(outlineOfBox(width, height));
  }
  tables["glyf"] = Buffer.concat(outlines);
  tables["loca"] = u32(starts, end);
  tables["head"]!.writeInt16BE(1, 50);

  const hmtx = tables["hmtx"]!;
  const wideCount = tables["hhea"]!.readUInt16BE(34);
  const leftEdge = (glyph: number) => hmtx.readInt16BE(glyph < wideCount ? 4 * glyph + 2 : 4 * wideCount + 2 * (glyph - wideCount));
  const widths = Array.from({ length: count }, (_, glyph) => [widthOf(tables, glyph), leftEdge(glyph)]);
  tables["hmtx"] = u16(widths.flat(), boxes.flatMap(({ width }) => [width, 0]));
  tables["hhea"]!.writeUInt16BE(count + boxes.length, 34);
  if (tables["vmtx"]) tables["vmtx"] = Buffer.concat([tables["vmtx"], u16(boxes.map(() => 0))]);

  // Version 3 of this table has no names for glyphs, so it doesn't need any for the boxes.
  const post = Buffer.alloc(32);
  tables["post"]!.copy(post, 0, 0, 32);
  post.writeUInt32BE(0x30000, 0);
  tables["post"] = post;

  keepBoxesStill(tables, count, boxes.length);
}

const outlineOfBox = (width: number, height: number): Buffer =>
  Buffer.concat([
    u16(1, 0, 0, width, height, 3, 0), // one contour, its box, its last point, no instructions
    Buffer.from([1, 1, 1, 1]), // four corners
    u16(0, 0, width, 0),
    u16(0, height, 0, -height),
    u16(0),
  ]);

/** In a variable font, letters change with the weight. The boxes and the two numbers must not. */
function keepBoxesStill(tables: Font["tables"], count: number, added: number): void {
  const outlines = tables["gvar"];
  if (outlines) {
    const entry = outlines.readUInt16BE(14) & 1 ? 4 : 2;
    const end = 20 + entry * (count + 1);
    const header = Buffer.from(outlines.subarray(0, 20));
    header.writeUInt32BE(outlines.readUInt32BE(8) + entry * added, 8);
    header.writeUInt16BE(count + added, 12);
    header.writeUInt32BE(outlines.readUInt32BE(16) + entry * added, 16);
    const nothing = Array.from({ length: added }, () => outlines.subarray(end - entry, end));
    tables["gvar"] = Buffer.concat([header, outlines.subarray(20, end), ...nothing, outlines.subarray(end)]);
  }

  const widths = tables["HVAR"];
  if (widths) {
    const entries = Array.from({ length: count }, (_, glyph) => widthEntry(widths, glyph));
    const nothing = Array.from({ length: added }, () => 0xffffffff);
    const list = Buffer.concat([Buffer.from([0, 0x3f]), u16(count + added), u32(entries, nothing)]);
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
