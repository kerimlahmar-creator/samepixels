/** Small helpers for reading and writing the big-endian numbers that font files are made of. */

/** Lists can have a hundred thousand numbers, which is too many to pass as separate ones. */
type Numbers = (number | readonly number[])[];

export const u16 = (...numbers: Numbers): Buffer => {
  const values = numbers.flat();
  const out = Buffer.alloc(2 * values.length);
  values.forEach((value, i) => out.writeUInt16BE(value & 0xffff, 2 * i));
  return out;
};

export const u32 = (...numbers: Numbers): Buffer => {
  const values = numbers.flat();
  const out = Buffer.alloc(4 * values.length);
  values.forEach((value, i) => out.writeUInt32BE(value >>> 0, 4 * i));
  return out;
};

export const tag = (name: string): Buffer => Buffer.from(name.padEnd(4), "latin1");
export const tagAt = (data: Buffer, at: number): string => data.toString("latin1", at, at + 4);

/** Fills up to a multiple of four bytes, which is where the next table or glyph has to start. */
export const padded = (data: Buffer): Buffer =>
  data.length & 3 ? Buffer.concat([data, Buffer.alloc(4 - (data.length & 3))]) : data;

/** Reads a buffer from front to back. */
export class Reader {
  constructor(readonly data: Buffer, public at = 0) {}

  u8(): number {
    return this.data.readUInt8(this.at++);
  }
  u16(): number {
    this.at += 2;
    return this.data.readUInt16BE(this.at - 2);
  }
  i16(): number {
    this.at += 2;
    return this.data.readInt16BE(this.at - 2);
  }
  u32(): number {
    this.at += 4;
    return this.data.readUInt32BE(this.at - 4);
  }
  take(length: number): Buffer {
    if (length < 0 || this.at + length > this.data.length) throw new Error("the font file ends too early");
    this.at += length;
    return this.data.subarray(this.at - length, this.at);
  }
}

export const u24 = (value: number): Buffer => u32(value).subarray(1);
