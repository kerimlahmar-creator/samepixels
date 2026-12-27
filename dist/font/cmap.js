"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.readCharacterMap = readCharacterMap;
exports.writeCharacterMap = writeCharacterMap;
exports.addVariations = addVariations;
/** The table that says which glyph stands for which character. */
const bytes_1 = require("./bytes");
/** Best first: Windows and Unicode maps with every character, then those with the first 65,536, then symbol fonts. */
const PREFERRED = ["3,10", "0,6", "0,4", "3,1", "0,3", "0,2", "0,1", "0,0", "3,0"];
function readCharacterMap(cmap) {
    const parts = new Map();
    for (let i = 0; i < cmap.readUInt16BE(2); i++) {
        const entry = 4 + 8 * i;
        parts.set(`${cmap.readUInt16BE(entry)},${cmap.readUInt16BE(entry + 2)}`, cmap.readUInt32BE(entry + 4));
    }
    const best = PREFERRED.find((kind) => parts.has(kind));
    if (best === undefined || best === "3,0")
        return undefined; // symbol fonts have rules of their own
    const glyphs = readGlyphs(cmap, parts.get(best));
    if (!glyphs)
        return undefined;
    const variations = parts.get("0,5");
    return variations === undefined
        ? { glyphs }
        : { glyphs, variations: cmap.subarray(variations, variations + cmap.readUInt32BE(variations + 2)) };
}
function readGlyphs(cmap, start) {
    const glyphs = new Map();
    const format = cmap.readUInt16BE(start);
    if (format === 12) {
        for (let i = 0; i < cmap.readUInt32BE(start + 12); i++) {
            const group = start + 16 + 12 * i;
            const [first, last, glyph] = [0, 4, 8].map((field) => cmap.readUInt32BE(group + field));
            if (last > 0x10ffff)
                throw new Error("the font's character table is broken");
            for (let character = first; character <= last; character++)
                glyphs.set(character, glyph + character - first);
        }
        return glyphs;
    }
    if (format === 4) {
        const count = cmap.readUInt16BE(start + 6) / 2;
        const ends = start + 14;
        const starts = ends + 2 * count + 2;
        const deltas = starts + 2 * count;
        const offsets = deltas + 2 * count;
        for (let i = 0; i < count; i++) {
            const last = cmap.readUInt16BE(ends + 2 * i);
            const first = cmap.readUInt16BE(starts + 2 * i);
            const delta = cmap.readUInt16BE(deltas + 2 * i);
            const offset = cmap.readUInt16BE(offsets + 2 * i);
            for (let character = first; character <= last && character < 0xffff; character++) {
                let glyph = character;
                if (offset) {
                    const at = offsets + 2 * i + offset + 2 * (character - first);
                    glyph = at + 2 <= cmap.length ? cmap.readUInt16BE(at) : 0;
                    if (!glyph)
                        continue;
                }
                glyph = (glyph + delta) & 0xffff;
                if (glyph)
                    glyphs.set(character, glyph);
            }
        }
        return glyphs;
    }
    return undefined;
}
function writeCharacterMap({ glyphs, variations }) {
    const groups = [];
    for (const [character, glyph] of [...glyphs].sort(([a], [b]) => a - b)) {
        const group = groups.at(-1);
        if (group && character === group[1] + 1 && glyph === group[2] + character - group[0])
            group[1] = character;
        else
            groups.push([character, character, glyph]);
    }
    const main = Buffer.concat([(0, bytes_1.u16)(12, 0), (0, bytes_1.u32)(16 + 12 * groups.length, 0, groups.length), (0, bytes_1.u32)(groups.flat())]);
    if (!variations)
        return Buffer.concat([(0, bytes_1.u16)(0, 1, 3, 10), (0, bytes_1.u32)(12), main]);
    const header = 4 + 2 * 8;
    return Buffer.concat([(0, bytes_1.u16)(0, 2, 0, 5), (0, bytes_1.u32)(header + main.length), (0, bytes_1.u16)(3, 10), (0, bytes_1.u32)(header), main, variations]);
}
/**
 * Says which glyph stands for each of the characters if a variation selector follows. The characters have to be in order. If the
 * font has something to say about that selector already, that stays.
 */
function addVariations(map, selector, characters, glyph) {
    const old = map.variations ?? Buffer.concat([(0, bytes_1.u16)(14), (0, bytes_1.u32)(10, 0)]);
    const count = old.readUInt32BE(6);
    const size = 11;
    const records = Array.from({ length: count }, (_, i) => Buffer.from(old.subarray(10 + size * i, 10 + size * (i + 1))));
    const selectorOf = (record) => record.readUIntBE(0, 3);
    if (records.some((record) => selectorOf(record) === selector))
        return;
    for (const record of records) {
        for (const field of [3, 7]) {
            const start = record.readUInt32BE(field);
            if (start)
                record.writeUInt32BE(start + size, field);
        }
    }
    records.push(Buffer.concat([(0, bytes_1.u24)(selector), (0, bytes_1.u32)(0, old.length + size)]));
    records.sort((a, b) => selectorOf(a) - selectorOf(b));
    const list = Buffer.concat([(0, bytes_1.u32)(characters.length), ...characters.flatMap((character) => [(0, bytes_1.u24)(character), (0, bytes_1.u16)(glyph)])]);
    const length = old.length + size + list.length;
    map.variations = Buffer.concat([(0, bytes_1.u16)(14), (0, bytes_1.u32)(length, count + 1), ...records, old.subarray(10 + size * count), list]);
}
