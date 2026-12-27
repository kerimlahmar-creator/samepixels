/**
 * Makes a color glyph out of every glyph. A color glyph is a small drawing: here "fill this outline with the text color".
 * Chromium paints those itself, with the same code everywhere, instead of asking the system to draw a letter.
 * https://learn.microsoft.com/typography/opentype/spec/colr
 */
import { u16, u32 } from "./bytes";
import type { Font } from "./file";

const PAINT_SOLID = 2;
const PAINT_GLYPH = 10;
const TEXT_COLOR = 0xffff;
const OPAQUE = 0x4000;

export function colorTables(glyphCount: number): Pick<Font["tables"], "COLR" | "CPAL"> {
  const header = Buffer.concat([u16(1, 0), u32(0, 0), u16(0), u32(34, 0, 0, 0, 0)]);

  // A list that says where the drawing of each glyph starts, then the drawings, which all share one fill.
  const list = Buffer.alloc(4 + 6 * glyphCount);
  const drawings = Buffer.alloc(6 * glyphCount);
  const fill = Buffer.concat([Buffer.from([PAINT_SOLID]), u16(TEXT_COLOR, OPAQUE)]);
  const fillAt = list.length + drawings.length;
  list.writeUInt32BE(glyphCount, 0);
  for (let glyph = 0; glyph < glyphCount; glyph++) {
    const at = list.length + 6 * glyph;
    list.writeUInt16BE(glyph, 4 + 6 * glyph);
    list.writeUInt32BE(at, 6 + 6 * glyph);
    drawings.writeUInt8(PAINT_GLYPH, 6 * glyph);
    drawings.writeUIntBE(fillAt - at, 6 * glyph + 1, 3);
    drawings.writeUInt16BE(glyph, 6 * glyph + 4);
  }

  // The palette is never used, but a font with color glyphs has to have one: a single black.
  const palette = Buffer.concat([u16(0, 1, 1, 1), u32(14), u16(0), Buffer.from([0, 0, 0, 255])]);
  return { COLR: Buffer.concat([header, list, drawings, fill]), CPAL: palette };
}
