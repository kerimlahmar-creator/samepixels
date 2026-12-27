"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.colorTables = colorTables;
/**
 * Makes a color glyph out of every glyph. A color glyph is a small drawing: here "this outline, filled with the text color".
 * Chromium paints those itself, with the same code everywhere, instead of asking the system to draw a letter.
 * https://learn.microsoft.com/typography/opentype/spec/colr
 */
const bytes_1 = require("./bytes");
const PAINT_LAYERS = 1;
const PAINT_SOLID = 2;
const PAINT_GLYPH = 10;
const PAINT_MOVED = 14;
const PAINT_COMPOSITE = 32;
const SOURCE_IN = 5;
const TEXT_COLOR = 0xffff;
const BLACK = 0;
const OPAQUE = 0x4000;
/**
 * See-through text would come out too faint, because Chromium applies its opacity twice: to the color that the drawing uses, and
 * again to the finished drawing. So the drawing puts on coat after coat of the color, until nothing shines through anymore.
 */
const COATS = 64;
const fillWith = (color) => Buffer.concat([Buffer.from([PAINT_SOLID]), (0, bytes_1.u16)(color, OPAQUE)]);
const layersFrom = (first, count) => Buffer.concat([Buffer.from([PAINT_LAYERS, count]), (0, bytes_1.u32)(first)]);
/** Paints the first drawing, but only where the second one is. The numbers say how far away they are. */
const paintInside = (paint, shape) => Buffer.concat([Buffer.from([PAINT_COMPOSITE]), (0, bytes_1.u24)(paint), Buffer.from([SOURCE_IN]), (0, bytes_1.u24)(shape)]);
const outlineOf = (glyph, fill) => Buffer.concat([Buffer.from([PAINT_GLYPH]), (0, bytes_1.u24)(fill), (0, bytes_1.u16)(glyph)]);
/** With `boldness`, every outline grows by that much, half of it on each side. */
function colorTables(glyphCount, boldness = 0) {
    const moves = boldness ? movesFor(boldness) : [];
    // The drawing of a glyph is the text color inside of its shape. The shape is a black outline, or a few of them if it is bold.
    const size = 8 + 6;
    const drawings = Array.from({ length: glyphCount }, (_, glyph) => {
        const left = size * (glyphCount - glyph); // up to what all drawings share
        const shape = moves.length ? layersFrom(COATS + moves.length * glyph, moves.length) : outlineOf(glyph, left - 8 + 6);
        return Buffer.concat([paintInside(left, 8), shape]);
    });
    const shared = [layersFrom(0, COATS), fillWith(BLACK)];
    // A list that says where the drawing of each glyph starts, and then the drawings.
    const starts = drawings.map((_, glyph) => Buffer.concat([(0, bytes_1.u16)(glyph), (0, bytes_1.u32)(4 + 6 * glyphCount + size * glyph)]));
    const base = Buffer.concat([(0, bytes_1.u32)(glyphCount), ...starts, ...drawings, ...shared]);
    const header = Buffer.concat([(0, bytes_1.u16)(1, 0), (0, bytes_1.u32)(0, 0), (0, bytes_1.u16)(0), (0, bytes_1.u32)(34, 34 + base.length, 0, 0, 0)]);
    // A font with color glyphs has to have a palette: a single black.
    const palette = Buffer.concat([(0, bytes_1.u16)(0, 1, 1, 1), (0, bytes_1.u32)(14), (0, bytes_1.u16)(0), Buffer.from([0, 0, 0, 255])]);
    return { COLR: Buffer.concat([header, base, layerList(glyphCount, moves)]), CPAL: palette };
}
/** Browsers make a font bold by drawing it with a thicker pen. This does it by drawing every outline four times, a little apart. */
function movesFor(boldness) {
    const half = Math.round(boldness / 2);
    return [[-half, 0], [half, 0], [0, -half], [0, half]];
}
/** All coats of the text color, which are one and the same, and then four moved outlines for each glyph of a bold font. */
function layerList(glyphCount, moves) {
    const count = COATS + glyphCount * moves.length;
    const first = 4 + 4 * count;
    const color = fillWith(TEXT_COLOR);
    const starts = Array.from({ length: COATS }, () => first);
    const layers = [color];
    // Each glyph has its four moves, followed by the black outline that they all move.
    const movesLength = 8 * moves.length;
    const groupLength = movesLength + 6;
    for (let glyph = 0; moves.length && glyph < glyphCount; glyph++) {
        moves.forEach(([x, y], i) => {
            starts.push(first + color.length + groupLength * glyph + 8 * i);
            layers.push(Buffer.concat([Buffer.from([PAINT_MOVED]), (0, bytes_1.u24)(movesLength - 8 * i), (0, bytes_1.u16)(x, y)]));
        });
        layers.push(outlineOf(glyph, groupLength * (glyphCount - glyph) - movesLength));
    }
    return Buffer.concat([(0, bytes_1.u32)(count, starts), ...layers, fillWith(BLACK)]);
}
