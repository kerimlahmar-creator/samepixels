/**
 * Makes a color glyph out of every glyph. A color glyph is a small drawing: here "fill this outline with the text color".
 * Chromium paints those itself, with the same code everywhere, instead of asking the system to draw a letter.
 * https://learn.microsoft.com/typography/opentype/spec/colr
 */
import { u16, u24, u32 } from "./bytes";
import type { Font } from "./file";

const PAINT_LAYERS = 1;
const PAINT_SOLID = 2;
const PAINT_GLYPH = 10;
const PAINT_MOVED = 14;
const PAINT_COMPOSITE = 32;
const SOURCE_IN = 5;
const TEXT_COLOR = 0xffff;
const BLACK = 0;
const OPAQUE = 0x4000;

const fillWith = (color: number): Buffer => Buffer.concat([Buffer.from([PAINT_SOLID]), u16(color, OPAQUE)]);

/** With `boldness`, every outline grows by that much, half of it on each side. */
export function colorTables(glyphCount: number, boldness = 0): Pick<Font["tables"], "COLR" | "CPAL"> {
  const { drawings, starts, layers } = boldness ? boldDrawings(glyphCount, boldness) : plainDrawings(glyphCount);
  // A list that says where the drawing of each glyph starts, and then the drawings.
  const list = Buffer.concat([u32(glyphCount), ...starts.map((start, glyph) => Buffer.concat([u16(glyph), u32(4 + 6 * glyphCount + start)]))]);
  const base = Buffer.concat([list, drawings]);
  const header = Buffer.concat([u16(1, 0), u32(0, 0), u16(0), u32(34, layers ? 34 + base.length : 0, 0, 0, 0)]);

  // A font with color glyphs has to have a palette: a single black.
  const palette = Buffer.concat([u16(0, 1, 1, 1), u32(14), u16(0), Buffer.from([0, 0, 0, 255])]);
  return { COLR: Buffer.concat([header, base, layers ?? Buffer.alloc(0)]), CPAL: palette };
}

interface Drawings {
  drawings: Buffer;
  starts: number[];
  /** Parts of drawings that consist of more than one, all in one list. */
  layers?: Buffer;
}

/** "Fill the outline with the text color." All drawings share one fill, at the end. */
function plainDrawings(glyphCount: number): Drawings {
  const size = 6;
  const parts: Buffer[] = [];
  for (let glyph = 0; glyph < glyphCount; glyph++) {
    parts.push(Buffer.concat([Buffer.from([PAINT_GLYPH]), u24(size * (glyphCount - glyph)), u16(glyph)]));
  }
  return { drawings: Buffer.concat([...parts, fillWith(TEXT_COLOR)]), starts: parts.map((_, i) => size * i) };
}

/**
 * Browsers make a font bold by drawing it with a thicker pen. This does it by drawing every outline nine times, a little apart.
 * The nine are black at first, and take on the text color together. Otherwise see-through text would be darker where they overlap.
 */
function boldDrawings(glyphCount: number, boldness: number): Drawings {
  const half = Math.round(boldness / 2);
  const moves = [-half, 0, half].flatMap((x) => [-half, 0, half].map((y) => [x, y] as const));

  // Each drawing: put the text color into whatever the layers have painted, then the list of its layers, then the text color.
  const drawings: Buffer[] = [];
  for (let glyph = 0; glyph < glyphCount; glyph++) {
    const paint = [Buffer.from([PAINT_COMPOSITE]), u24(14), Buffer.from([SOURCE_IN]), u24(8)];
    const list = [Buffer.from([PAINT_LAYERS, moves.length]), u32(glyph * moves.length)];
    drawings.push(Buffer.concat([...paint, ...list, fillWith(TEXT_COLOR)]));
  }

  // The layers of each glyph are nine moves, followed by the black outline that they all move.
  const count = glyphCount * moves.length;
  const movesLength = 8 * moves.length;
  const groupLength = movesLength + 6;
  const layerStarts: number[] = [];
  const layers: Buffer[] = [];
  for (let glyph = 0; glyph < glyphCount; glyph++) {
    moves.forEach(([x, y], i) => {
      layerStarts.push(4 + 4 * count + groupLength * glyph + 8 * i);
      layers.push(Buffer.concat([Buffer.from([PAINT_MOVED]), u24(movesLength - 8 * i), u16(x, y)]));
    });
    layers.push(Buffer.concat([Buffer.from([PAINT_GLYPH]), u24(groupLength * (glyphCount - glyph) - movesLength), u16(glyph)]));
  }
  return {
    drawings: Buffer.concat(drawings),
    starts: drawings.map(({ length }, i) => length * i),
    layers: Buffer.concat([u32(count, ...layerStarts), ...layers, fillWith(BLACK)]),
  };
}
