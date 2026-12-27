"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.isMarked = exports.MARK = void 0;
exports.markName = markName;
/** Marks a font that has been converted, in its PostScript name. That name is how the report recognizes the font again. */
const bytes_1 = require("./bytes");
exports.MARK = "samepixels-";
const WIDE_MARK = (0, bytes_1.u16)([...Buffer.from(exports.MARK, "latin1")]);
const isMarked = (table) => !!table && (table.includes(WIDE_MARK) || table.includes(exports.MARK, 0, "latin1"));
exports.isMarked = isMarked;
const POSTSCRIPT_NAME = 6;
const LONGEST = 63;
function markName(table) {
    const count = table.readUInt16BE(2);
    const strings = table.readUInt16BE(4);
    const out = Buffer.from(table);
    const added = [];
    let end = table.length;
    for (let i = 0; i < count; i++) {
        const entry = 6 + 12 * i;
        const [platform, , , id, length, offset] = Array.from({ length: 6 }, (_, k) => table.readUInt16BE(entry + 2 * k));
        if (id !== POSTSCRIPT_NAME || end - strings > 0xffff)
            continue;
        const isWide = platform !== 1; // everyone but the old Macintosh platform writes two bytes for a letter
        const old = table.subarray(strings + offset, strings + offset + length);
        const mark = isWide ? WIDE_MARK : Buffer.from(exports.MARK, "latin1");
        const name = Buffer.concat([mark, old]).subarray(0, isWide ? 2 * LONGEST : LONGEST);
        out.writeUInt16BE(name.length, entry + 8);
        out.writeUInt16BE(end - strings, entry + 10);
        added.push(name);
        end += name.length;
    }
    return Buffer.concat([out, ...added]);
}
