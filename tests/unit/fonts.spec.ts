import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { readCharacterMap } from "../../dist/font/cmap";
import { convertFont } from "../../dist/font/convert";
import { type Font, readFont } from "../../dist/font/file";

const read = (path: string) => readFileSync(`node_modules/${path}`);
const PLEX = "@ibm/plex-sans/fonts/complete";
const LORA = "@fontsource/lora/files/lora-latin-400-normal.woff2";
const VARIABLE = "@fontsource-variable/roboto-flex/files/roboto-flex-latin-wght-normal.woff2";

const table = ({ tables }: Font, name: string): Buffer => {
  const found = tables[name];
  if (!found) throw new Error(`no ${name}`);
  return found;
};
const glyphCount = (font: Font) => table(font, "maxp").readUInt16BE(4);
const widths = (font: Font) => {
  const wide = table(font, "hhea").readUInt16BE(34);
  return Array.from({ length: glyphCount(font) }, (_, glyph) => table(font, "hmtx").readUInt16BE(4 * Math.min(glyph, wide - 1)));
};
/** The box around each glyph. */
const boxes = (font: Font) => {
  const isLong = table(font, "head").readInt16BE(50) === 1;
  const start = (glyph: number) => (isLong ? table(font, "loca").readUInt32BE(4 * glyph) : 2 * table(font, "loca").readUInt16BE(2 * glyph));
  return Array.from({ length: glyphCount(font) }, (_, glyph) =>
    start(glyph) === start(glyph + 1) ? "empty" : table(font, "glyf").subarray(start(glyph) + 2, start(glyph) + 10).toString("hex"),
  );
};

test("WOFF and WOFF2 lead to the same font", () => {
  const [woff, woff2] = [readFont(read(`${PLEX}/woff/IBMPlexSans-Italic.woff`)), readFont(read(`${PLEX}/woff2/IBMPlexSans-Italic.woff2`))];
  expect(glyphCount(woff2)).toBe(glyphCount(woff));
  expect(widths(woff2)).toEqual(widths(woff));
  expect(boxes(woff2)).toEqual(boxes(woff));
  expect(readCharacterMap(table(woff2, "cmap"))).toEqual(readCharacterMap(table(woff, "cmap")));
});

for (const path of [LORA, VARIABLE, `${PLEX}/woff2/IBMPlexSans-Regular.woff2`]) {
  test(`only draws ${path.split("/").pop()} in another way`, () => {
    const before = readFont(read(path));
    for (const bold of [false, true]) {
      const after = readFont(convertFont(read(path), bold)!);
      const added = glyphCount(after) - glyphCount(before);
      expect(added).toBeGreaterThan(0);
      expect(widths(after).slice(0, -added)).toEqual(widths(before));
      expect(boxes(after).slice(0, -added)).toEqual(boxes(before));
      expect(table(after, "GPOS")).toEqual(table(before, "GPOS"));
      expect(table(after, "COLR").readUInt32BE(34)).toBe(glyphCount(before));
      // The fonts still have the same letters. Only the "x" is a decoy, and there is one more space.
      const [old, now] = [before, after].map((font) => readCharacterMap(table(font, "cmap"))!.glyphs) as [Map<number, number>, Map<number, number>];
      for (const [character, glyph] of old) if (character !== 0x78 && character !== 0x202f) expect(now.get(character)).toBe(glyph);
      expect(now.get(0x202f)).toBe(old.get(0x20));
    }
  });
}

test("leaves fonts alone that are made of color glyphs", () => {
  const emoji = read("@fontsource/noto-color-emoji/files/noto-color-emoji-emoji-400-normal.woff2");
  expect(convertFont(emoji)).toBeUndefined();
  expect(convertFont(convertFont(read(LORA))!)).toBeUndefined();
});

test("says what is wrong with a broken font", () => {
  expect(() => convertFont(Buffer.from("<!doctype html><title>404</title>"))).toThrow("not a TTF, OTF, WOFF or WOFF2 file");
  expect(() => convertFont(Buffer.alloc(0))).toThrow("not a font file");
  for (const path of [LORA, `${PLEX}/woff/IBMPlexSans-Italic.woff`]) {
    const file = read(path);
    for (let length = 40; length < file.length; length += Math.ceil(file.length / 60)) expect(() => convertFont(file.subarray(0, length))).toThrow();
  }
});
