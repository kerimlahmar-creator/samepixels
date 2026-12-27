"use strict";
/** Small helpers for reading and writing the big-endian numbers that font files are made of. */
Object.defineProperty(exports, "__esModule", { value: true });
exports.u24 = exports.Reader = exports.padded = exports.tagAt = exports.tag = exports.u32 = exports.u16 = void 0;
const u16 = (...numbers) => {
    const values = numbers.flat();
    const out = Buffer.alloc(2 * values.length);
    values.forEach((value, i) => out.writeUInt16BE(value & 0xffff, 2 * i));
    return out;
};
exports.u16 = u16;
const u32 = (...numbers) => {
    const values = numbers.flat();
    const out = Buffer.alloc(4 * values.length);
    values.forEach((value, i) => out.writeUInt32BE(value >>> 0, 4 * i));
    return out;
};
exports.u32 = u32;
const tag = (name) => Buffer.from(name.padEnd(4), "latin1");
exports.tag = tag;
const tagAt = (data, at) => data.toString("latin1", at, at + 4);
exports.tagAt = tagAt;
/** Fills up to a multiple of four bytes, which is where the next table or glyph has to start. */
const padded = (data) => data.length & 3 ? Buffer.concat([data, Buffer.alloc(4 - (data.length & 3))]) : data;
exports.padded = padded;
/** Reads a buffer from front to back. */
class Reader {
    data;
    at;
    constructor(data, at = 0) {
        this.data = data;
        this.at = at;
    }
    u8() {
        return this.data.readUInt8(this.at++);
    }
    u16() {
        this.at += 2;
        return this.data.readUInt16BE(this.at - 2);
    }
    i16() {
        this.at += 2;
        return this.data.readInt16BE(this.at - 2);
    }
    u32() {
        this.at += 4;
        return this.data.readUInt32BE(this.at - 4);
    }
    take(length) {
        if (length < 0 || this.at + length > this.data.length)
            throw new Error("the font file ends too early");
        this.at += length;
        return this.data.subarray(this.at - length, this.at);
    }
}
exports.Reader = Reader;
const u24 = (value) => (0, exports.u32)(value).subarray(1);
exports.u24 = u24;
